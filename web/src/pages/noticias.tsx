import { RefreshCw } from "lucide-react";
import { useState } from "react";
import type { NewsItem } from "../../../shared/types.ts";
import { post, useApi, useAppState } from "../api.ts";
import { ago, dt } from "../format.ts";
import { ActionButton, Banner, Card, Empty, Out, Page, Tag, Wait } from "../ui.tsx";

type Data = { items: NewsItem[]; lastAt: string | null; sources: { name: string; error: string | null }[] };
export function Noticias() {
  const s = useAppState();
  const r = useApi<Data>("/api/noticias", "noticias");
  const [tag, setTag] = useState("");
  const d = r.data;
  const tags = [...new Set((d?.items ?? []).flatMap((x) => x.tags))].sort();
  const list = (d?.items ?? []).filter((x) => !tag || x.tags.includes(tag));
  const bad = d?.sources.filter((x) => x.error) ?? [];
  return (
    <Page
      title="Noticias"
      note={"Titulares de fuentes públicas, con su enlace original. " + (s.settings.news ? "Se actualizan cada 10 minutos. Última vez " + ago(d?.lastAt) + "." : "La actualización automática está apagada en Configuración.")}
      actions={
        <ActionButton icon={<RefreshCw />} action={() => post("/api/noticias/actualizar")}>
          Actualizar
        </ActionButton>
      }
    >
      <Wait r={r} />
      {bad.map((x) => (
        <Banner key={x.name} tone="warn">
          {x.name}: {x.error}
        </Banner>
      ))}
      <div className="chips" role="group" aria-label="Tema">
        <button type="button" className="chip" aria-pressed={!tag} onClick={() => setTag("")}>
          Todas
        </button>
        {tags.map((t) => (
          <button key={t} type="button" className="chip" aria-pressed={t === tag} onClick={() => setTag(t === tag ? "" : t)}>
            {t}
          </button>
        ))}
      </div>
      {d && !list.length ? (
        <Empty title="Sin titulares">Pulsa Actualizar para leer las fuentes ahora.</Empty>
      ) : (
        <Card>
          <ul className="list">
            {list.map((x) => (
              <li key={x.id}>
                <span className="num c-mute nowrap">{dt(x.at)}</span>
                <span className="grow">
                  <Out href={x.link}>{x.title}</Out> <span className="hint">{x.source}</span>
                </span>
                {x.tags.map((t) => (
                  <Tag key={t}>{t}</Tag>
                ))}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}
