# Arquitectura

```mermaid
flowchart LR
  IQ[IQ Option DEMO / REAL] <--> C[Conectores]
  B[Datos públicos] --> H[Mercado]
  C --> H
  H --> E[Escáner]
  H --> Q[Motor cuantitativo]
  Q --> R[Robot]
  Q --> L[Laboratorio]
  IA -. ideas .-> L
  L -->|reglas a prueba, solo DEMO| R
  IA[Agentes de IA] -. veto .-> R
  IA -. propuesta .-> X
  R --> X[Motor de ejecución]
  P[Persona] --> X
  X --> G{Riesgo}
  G -->|todas las reglas bien| C
```

## Los tres motores

- **Cuantitativo** (`shared/`, `server/quant/`): indicadores, estrategias y pruebas. Determinista y sin IA.
- **IA** (`server/ai/`): explica, propone y puede vetar. Si no está, el resto sigue igual.
- **Ejecución** (`server/exec/`): registra, revisa, envía una vez y verifica.

## Laboratorio

`server/lab/` busca reglas y las prueba. No envía órdenes: activa estrategias en DEMO y el robot las opera con las mismas reglas de riesgo.

- `study.ts`: cálculo puro. Genera las reglas con una semilla y las mide en tres tramos: 50 % para elegir, 25 % para comprobar y 25 % final. Una operación que cruza de un tramo a otro no cuenta.
- `worker.ts`: hace el estudio en otro hilo, para que el robot y la interfaz no esperen. También vuelve a medir las reglas que ya están a prueba.
- `lab.ts`: el ciclo, las pruebas en DEMO, el retiro y el diario.
- `markets.ts`, `markets-worker.ts` y `survey.ts`: lo mismo para otros mercados, restando margen, comisión y cargo por noche. Mide por grupos y en bloques de 30 días, y descuenta la tendencia del propio mercado. No activa nada.

La suerte se mide por día y no por operación, porque las señales del mismo día en varios pares se parecen. Lo exigido (`strengthNeeded` en `shared/stats.ts`) sube con el número de reglas distintas que ya presentaron el examen: así la mejor de muchas no pasa solo por ser la mejor.

## Avisos y Telegram

- `pulse.ts` guarda un latido. Un salto entre dos latidos es una interrupción.
- `summary.ts` arma el resumen con lo que hay en la base. No usa IA.
- `telegram.ts` lee los mensajes del bot preguntando a Telegram, sin abrir ningún puerto. Solo puede consultar y llamar a `robot.kill()`.

## Vida de una orden

`propuesta` → `enviando` → `abierta` → `cerrada`

- `rechazada`: no cumplió una regla.
- `descartada` o `vencida`: no se aprobó.
- `fallida`: el bróker dijo que no, o se comprobó que no existe.
- `incierta`: se envió y no hubo respuesta. Se busca leyendo y bloquea las demás.

Las órdenes se procesan de una en una, así cada revisión de riesgo ya cuenta la anterior. Lo que estaba en `enviando` cuando se cerró el programa pasa a `incierta`.

## Decisiones

- **SQLite de Node:** sin servidor de base de datos ni módulos que compilar.
- **Un solo proceso:** el robot vive en el servidor, no en el navegador.
- **Un conector por entorno:** una orden DEMO no tiene camino hacia el saldo REAL.
- **La misma función opera y se prueba:** `prepare()` en `shared/strategies.ts`.
- **Datos públicos de Binance:** precios reales para analizar sin conectar el bróker. No son ejecutables.
- **Otro bróker:** se agrega escribiendo un adaptador del contrato en `server/broker/types.ts`.

## Prueba histórica

La señal sale al cierre de una vela y la entrada es la apertura siguiente, con deslizamiento en contra. En opciones solo cuentan las horas en que el bróker las vende y las velas desde las que se puede abrir con la duración exacta. Si una vela toca stop y objetivo, cuenta el stop. El 70 % inicial ajusta y el 30 % final solo mide. No modela el margen de compra y venta variable ni los cambios de pago del bróker.
