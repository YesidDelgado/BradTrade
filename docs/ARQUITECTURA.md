# Arquitectura

```mermaid
flowchart LR
  IQ[IQ Option DEMO / REAL] <--> C[Conectores]
  B[Datos públicos] --> H[Mercado]
  C --> H
  H --> E[Escáner]
  H --> Q[Motor cuantitativo]
  Q --> R[Robot]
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

La señal sale al cierre de una vela y la entrada es la apertura siguiente, con deslizamiento en contra. Si una vela toca stop y objetivo, cuenta el stop. El 70 % inicial ajusta y el 30 % final solo mide. No modela el margen de compra y venta variable ni los cambios de pago del bróker.
