/** Todo lo demás, en un solo sitio y con una frase que dice para qué sirve. */
import { AUTONOMY } from "../../../shared/types.ts";
import { useAppState } from "../api.ts";
import { go, MORE } from "../nav.ts";
import { Card, Page } from "../ui.tsx";

export function Ajustes() {
  const s = useAppState();
  return (
    <Page title="Ajustes" note={"El robot funciona sin tocar nada de esto. Modo actual: " + AUTONOMY.find(([k]) => k === s.robot.mode)![1] + "."}>
      <div className="cols two">
        {MORE.map(([name, items]) => (
          <Card key={name} title={name}>
            <ul className="list links">
              {items.map(([id, label, Icon, about]) => (
                <li key={id}>
                  <a href={"/" + id} onClick={(e) => (e.preventDefault(), go(id))}>
                    <Icon />
                    <span className="grow">
                      <strong>{label}</strong>
                      <span className="hint">{about}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </Page>
  );
}
