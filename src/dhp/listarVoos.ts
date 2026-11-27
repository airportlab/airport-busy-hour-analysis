import * as duckdb from "@duckdb/duckdb-wasm";
import ehWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import mvpWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url";
import ehWasm from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import mvpWasm from "@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url";

const OBRIGATORIAS = [
  "NR_AEROPORTO_REFERENCIA",
  "NR_MOVIMENTO_TIPO",
  "DT_CALCO",
  "HH_CALCO",
  "QT_PAX_LOCAL",
  "QT_PAX_CONEXAO_DOMESTICO",
  "QT_PAX_CONEXAO_INTERNACIONAL",
] as const;

const BASE = "base.parquet";
const PACOTES: duckdb.DuckDBBundles = {
  mvp: { mainModule: mvpWasm, mainWorker: mvpWorker },
  eh: { mainModule: ehWasm, mainWorker: ehWorker },
};

const ICAO = /^[A-Z0-9]{4}$/;
const DATA = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export type Voo = {
  horario: string;
  movimento: string;
  natureza: string;
  servico: string;
  box: string;
  terminal: string;
  paxLocal: number;
  paxConexaoDomestico: number;
  paxConexaoInternacional: number;
};

class ListaErro extends Error {}

type Linha = Record<string, unknown>;

function ident(nome: string): string {
  return `"${nome.replaceAll('"', '""')}"`;
}

function sqlTexto(valor: string): string {
  return `'${valor.replaceAll("'", "''")}'`;
}

function texto(valor: unknown): string {
  return valor == null ? "" : String(valor).trim();
}

function numero(valor: unknown): number {
  if (typeof valor === "bigint") return Number(valor);
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : 0;
  if (valor == null || valor === "") return 0;
  const convertido = Number(valor);
  return Number.isFinite(convertido) ? convertido : 0;
}

function campo(linha: Linha, nome: string): unknown {
  if (Object.prototype.hasOwnProperty.call(linha, nome)) return linha[nome];
  const menor = nome.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(linha, menor)) return linha[menor];
  return undefined;
}

function horario(valor: unknown): string {
  const lido = texto(valor);
  const match = /^(\d{2}:\d{2}:\d{2})/.exec(lido);
  return match ? match[1] : lido;
}

function dataValida(valor: string): boolean {
  const match = DATA.exec(valor);
  if (!match) return false;
  const ano = Number(match[1]);
  const mes = Number(match[2]);
  const dia = Number(match[3]);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  return (
    data.getUTCFullYear() === ano &&
    data.getUTCMonth() === mes - 1 &&
    data.getUTCDate() === dia
  );
}

function pedido(aeroporto: string, data: string, hora: number): {
  aeroporto: string;
  data: string;
  hora: string;
} {
  const codigo = aeroporto.trim().toUpperCase();
  if (!ICAO.test(codigo)) {
    throw new ListaErro("Informe o código ICAO com quatro letras ou números.");
  }
  if (!dataValida(data)) {
    throw new ListaErro("Informe uma data válida.");
  }
  if (!Number.isInteger(hora) || hora < 0 || hora > 23) {
    throw new ListaErro("Informe a hora cheia, de 0 a 23.");
  }
  return { aeroporto: codigo, data, hora: String(hora).padStart(2, "0") };
}

async function consultar(
  conn: duckdb.AsyncDuckDBConnection,
  sql: string,
): Promise<Linha[]> {
  const tabela = await conn.query(sql);
  return tabela.toArray() as Linha[];
}

async function colunasDe(
  conn: duckdb.AsyncDuckDBConnection,
): Promise<Set<string>> {
  const linhas = await consultar(
    conn,
    `SELECT column_name FROM (DESCRIBE SELECT * FROM read_parquet(${sqlTexto(BASE)}))`,
  );
  return new Set(
    linhas.map((linha) => texto(campo(linha, "column_name") ?? campo(linha, "name"))),
  );
}

function exigirColunas(presentes: Set<string>): void {
  const faltantes = OBRIGATORIAS.filter((coluna) => !presentes.has(coluna));
  if (faltantes.length > 0) {
    throw new ListaErro(
      `Colunas não encontradas no arquivo: ${faltantes.join(", ")}.`,
    );
  }
}

function textoOuVazio(presentes: Set<string>, coluna: string, alias: string): string {
  const origem = presentes.has(coluna)
    ? `CAST(${ident(coluna)} AS VARCHAR)`
    : "CAST(NULL AS VARCHAR)";
  return `${origem} AS ${ident(alias)}`;
}

function sqlVoos(
  presentes: Set<string>,
  aeroporto: string,
  data: string,
  hora: string,
): string {
  const instante = `${data} ${hora}:00:00`;
  const natureza = presentes.has("NR_NATUREZA")
    ? `, ${ident("NR_NATUREZA")} NULLS LAST`
    : "";
  return `
    SELECT
      substring(CAST(${ident("HH_CALCO")} AS VARCHAR), 1, 8) AS ${ident("horario")},
      CAST(${ident("NR_MOVIMENTO_TIPO")} AS VARCHAR) AS ${ident("movimento")},
      ${textoOuVazio(presentes, "NR_NATUREZA", "natureza")},
      ${textoOuVazio(presentes, "NR_SERVICE_TYPE", "servico")},
      ${textoOuVazio(presentes, "NR_BOX", "box")},
      ${textoOuVazio(presentes, "NR_TERMINAL", "terminal")},
      CAST(${ident("QT_PAX_LOCAL")} AS BIGINT) AS ${ident("pax_local")},
      CAST(${ident("QT_PAX_CONEXAO_DOMESTICO")} AS BIGINT) AS ${ident("pax_conexao_domestico")},
      CAST(${ident("QT_PAX_CONEXAO_INTERNACIONAL")} AS BIGINT) AS ${ident("pax_conexao_internacional")}
    FROM read_parquet(${sqlTexto(BASE)})
    WHERE TRIM(CAST(${ident("NR_AEROPORTO_REFERENCIA")} AS VARCHAR)) = ${sqlTexto(aeroporto)}
      AND date_trunc(
        'hour',
        CAST(${ident("DT_CALCO")} || ' ' || ${ident("HH_CALCO")} AS TIMESTAMP)
      ) = TIMESTAMP ${sqlTexto(instante)}
    ORDER BY
      ${ident("HH_CALCO")} NULLS LAST,
      ${ident("NR_MOVIMENTO_TIPO")} NULLS LAST${natureza}
  `;
}

function vooDe(linha: Linha): Voo {
  return {
    horario: horario(campo(linha, "horario")),
    movimento: texto(campo(linha, "movimento")),
    natureza: texto(campo(linha, "natureza")),
    servico: texto(campo(linha, "servico")),
    box: texto(campo(linha, "box")),
    terminal: texto(campo(linha, "terminal")),
    paxLocal: numero(campo(linha, "pax_local")),
    paxConexaoDomestico: numero(campo(linha, "pax_conexao_domestico")),
    paxConexaoInternacional: numero(campo(linha, "pax_conexao_internacional")),
  };
}

async function abrir(): Promise<duckdb.AsyncDuckDB> {
  const pacote = await duckdb.selectBundle(PACOTES);
  if (!pacote.mainWorker) {
    throw new ListaErro("Não foi possível iniciar o DuckDB no navegador.");
  }
  const worker = new Worker(pacote.mainWorker);
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
  try {
    await db.instantiate(pacote.mainModule);
    return db;
  } catch (erro) {
    await db.terminate().catch(() => undefined);
    throw erro;
  }
}

async function ajustar(conn: duckdb.AsyncDuckDBConnection): Promise<void> {
  for (const comando of [
    "SET threads = 1",
    "SET preserve_insertion_order = true",
    "SET TimeZone = 'UTC'",
  ]) {
    try {
      await conn.query(comando);
    } catch {
      // O bundle sem memória compartilhada já trabalha com uma thread.
    }
  }
}

function falha(erro: unknown): ListaErro {
  if (erro instanceof ListaErro) return erro;
  const detalhe = erro instanceof Error ? erro.message : String(erro);
  return new ListaErro(`Não foi possível listar os voos. ${detalhe}`);
}

export async function listarVoos(
  arquivo: File,
  aeroporto: string,
  data: string,
  hora: number,
): Promise<Voo[]> {
  const filtros = pedido(aeroporto, data, hora);
  let db: duckdb.AsyncDuckDB | null = null;
  try {
    db = await abrir();
    const conn = await db.connect();
    await ajustar(conn);
    await db.registerFileBuffer(
      BASE,
      new Uint8Array(await arquivo.arrayBuffer()),
    );
    const presentes = await colunasDe(conn);
    exigirColunas(presentes);
    const linhas = await consultar(
      conn,
      sqlVoos(presentes, filtros.aeroporto, filtros.data, filtros.hora),
    );
    return linhas.map(vooDe);
  } catch (erro) {
    throw falha(erro);
  } finally {
    if (db) await db.terminate().catch(() => undefined);
  }
}
