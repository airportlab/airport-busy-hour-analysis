import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Voo } from "../dhp/listarVoos";
import {
  gravarParquetLocal,
  lerParquetLocal,
} from "../geracao/parquetLocal";

const HORAS = Array.from({ length: 24 }, (_, hora) => hora);

function rotuloMovimento(codigo: string): string {
  if (codigo === "D") return "Embarque";
  if (codigo === "P") return "Desembarque";
  return codigo;
}

function rotuloNatureza(codigo: string): string {
  if (codigo === "D") return "Doméstico";
  if (codigo === "I") return "Internacional";
  return codigo;
}

function rotuloPax(valor: number): string {
  return valor.toLocaleString("pt-BR");
}

export function DhpPage() {
  const [base, setBase] = useState<File | null>(null);
  const [aeroporto, setAeroporto] = useState("");
  const [data, setData] = useState("");
  const [hora, setHora] = useState("");
  const [voos, setVoos] = useState<readonly Voo[] | null>(null);
  const [lendo, setLendo] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const [chaveArquivo, setChaveArquivo] = useState(0);
  const consulta = useRef(0);
  const gravacao = useRef(0);
  const montado = useRef(true);

  useEffect(() => {
    montado.current = true;
    let ativo = true;
    void lerParquetLocal()
      .then((guardado) => {
        if (!ativo || guardado == null) return;
        setBase(
          new File([guardado.blob], guardado.nome, {
            type: "application/octet-stream",
          }),
        );
      })
      .catch(() => {
        if (!ativo) return;
        setErro("Não foi possível ler o Parquet guardado neste navegador.");
      })
      .finally(() => {
        if (ativo) setLendo(false);
      });
    return () => {
      ativo = false;
      montado.current = false;
    };
  }, []);

  function limparResultado() {
    consulta.current += 1;
    setVoos(null);
    setOcupado(false);
  }

  async function escolher(arquivo: File) {
    const marca = gravacao.current + 1;
    gravacao.current = marca;
    limparResultado();
    setErro("");
    setBase(arquivo);
    try {
      await gravarParquetLocal({
        nome: arquivo.name,
        blob: arquivo,
        linhas: null,
      });
    } catch {
      if (!montado.current || gravacao.current !== marca) return;
      setErro(
        "O arquivo entrou nesta visita, mas não foi possível guardá-lo para a próxima.",
      );
    }
  }

  async function listar(evento: FormEvent) {
    evento.preventDefault();
    if (base == null) {
      setErro("Envie o arquivo de movimentação.");
      return;
    }
    const horaCheia = Number(hora);
    if (hora === "" || !Number.isInteger(horaCheia)) {
      setErro("Informe a hora cheia, de 0 a 23.");
      setVoos(null);
      return;
    }
    const marca = consulta.current + 1;
    consulta.current = marca;
    setErro("");
    setVoos(null);
    setOcupado(true);
    try {
      const { listarVoos } = await import("../dhp/listarVoos");
      const linhas = await listarVoos(base, aeroporto, data, horaCheia);
      if (consulta.current !== marca) return;
      setVoos(linhas);
    } catch (falha) {
      if (!montado.current || consulta.current !== marca) return;
      setErro(
        falha instanceof Error
          ? falha.message
          : "Não foi possível listar os voos.",
      );
    } finally {
      if (montado.current && consulta.current === marca) setOcupado(false);
    }
  }

  const travado = ocupado || lendo;

  return (
    <div className="stack">
      <section className="panel">
        <h2>DHP</h2>
        <p>
          O Parquet de movimentação é o arquivo DHP. Cada linha é um calço. A
          lista traz os calços de um aeroporto na data e na hora cheia. 14h vai
          de 14:00:00 a 14:59:59.
        </p>
        <form onSubmit={(evento) => void listar(evento)}>
          <label className="field" htmlFor="dhp-parquet">
            Arquivo DHP
            <input
              key={chaveArquivo}
              id="dhp-parquet"
              type="file"
              accept=".parquet,application/octet-stream"
              disabled={travado}
              onChange={(evento) => {
                const arquivo = evento.target.files?.[0];
                setChaveArquivo((valor) => valor + 1);
                if (arquivo == null) return;
                void escolher(arquivo);
              }}
            />
          </label>
          {base ? (
            <p>Carregado neste navegador: {base.name}.</p>
          ) : lendo ? null : (
            <p>Envie o arquivo de movimentação.</p>
          )}
          <div className="filtros">
            <label className="field" htmlFor="dhp-aeroporto">
              Aeroporto
              <input
                id="dhp-aeroporto"
                value={aeroporto}
                maxLength={4}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                disabled={travado}
                onChange={(evento) => {
                  setAeroporto(
                    evento.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, "")
                      .slice(0, 4),
                  );
                  limparResultado();
                  setErro("");
                }}
              />
            </label>
            <label className="field" htmlFor="dhp-data">
              Data
              <input
                id="dhp-data"
                type="date"
                value={data}
                disabled={travado}
                onChange={(evento) => {
                  setData(evento.target.value);
                  limparResultado();
                  setErro("");
                }}
              />
            </label>
            <label className="field" htmlFor="dhp-hora">
              Hora
              <select
                id="dhp-hora"
                value={hora}
                disabled={travado}
                onChange={(evento) => {
                  setHora(evento.target.value);
                  limparResultado();
                  setErro("");
                }}
              >
                <option value="">Hora</option>
                {HORAS.map((valor) => (
                  <option key={valor} value={String(valor)}>
                    {String(valor).padStart(2, "0")}h
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="actions">
            <button type="submit" disabled={travado || base == null}>
              {ocupado ? "Listando…" : "Listar voos"}
            </button>
          </div>
          {erro ? (
            <p className="erro" role="alert">
              {erro}
            </p>
          ) : null}
          {voos != null && voos.length === 0 ? (
            <p role="status">Nenhum voo neste aeroporto nesta hora.</p>
          ) : null}
          {voos != null && voos.length > 0 ? (
            <>
              <p className="voos-contagem" role="status">
                {voos.length.toLocaleString("pt-BR")}{" "}
                {voos.length === 1 ? "movimento" : "movimentos"}.
              </p>
              <div className="tabela-rolagem">
                <table className="tabela-voos">
                  <thead>
                    <tr>
                      <th scope="col">Horário</th>
                      <th scope="col">Movimento</th>
                      <th scope="col">Natureza</th>
                      <th scope="col">Serviço</th>
                      <th scope="col">Box</th>
                      <th scope="col">Terminal</th>
                      <th scope="col" className="num">
                        Pax local
                      </th>
                      <th scope="col" className="num">
                        Conexão doméstica
                      </th>
                      <th scope="col" className="num">
                        Conexão internacional
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {voos.map((voo, indice) => (
                      <tr key={`${voo.horario}-${voo.movimento}-${voo.natureza}-${voo.box}-${indice}`}>
                        <td>{voo.horario}</td>
                        <td>{rotuloMovimento(voo.movimento)}</td>
                        <td>{rotuloNatureza(voo.natureza)}</td>
                        <td>{voo.servico}</td>
                        <td>{voo.box}</td>
                        <td>{voo.terminal}</td>
                        <td className="num">{rotuloPax(voo.paxLocal)}</td>
                        <td className="num">
                          {rotuloPax(voo.paxConexaoDomestico)}
                        </td>
                        <td className="num">
                          {rotuloPax(voo.paxConexaoInternacional)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </form>
      </section>
    </div>
  );
}
