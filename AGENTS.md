# Guía para trabajar en BradTrade

Aplicación local de trading algorítmico: servidor Fastify en TypeScript (Node lo ejecuta sin compilar), interfaz React con Vite y datos en SQLite (`node:sqlite`).

- `shared/types.ts`: contratos entre servidor e interfaz. `shared/indicators.ts`, `patterns.ts`, `strategies.ts`, `stats.ts`, `options.ts` (duración y horario de las opciones): cálculo puro, sin red ni base.
- `server/app.ts`: arma los módulos, el ciclo de fondo, la seguridad local y las rutas.
- `server/exec/engine.ts`: única puerta de órdenes hacia el bróker. `server/exec/risk.ts`: reglas de riesgo.
- `server/broker/types.ts`: contrato de un bróker. `server/broker/iqoption/`: sesión, conexión y lectura de mensajes. `server/broker/public-data.ts`: precios públicos de Binance, solo consulta.
- `server/robot.ts`: ciclo por vela, modos de autonomía y consulta a la IA en cada señal. `server/account.ts`: DEMO, REAL y su habilitación.
- `server/quant/`: escáner, lectura técnica y pruebas históricas. `server/market/`: velas, calendario y noticias.
- `server/lab/`: aprendizaje del robot ("Robot" en la interfaz). `study.ts` mide reglas, `worker.ts` lo hace en otro hilo y `lab.ts` mantiene el equipo que opera en DEMO: primero las que pasan el examen y luego las que ganaron en los tres tramos del historial. Nunca OTC. `markets.ts` y `survey.ts` estudian otros mercados con sus costos, sin operar.
- `shared/market.ts` y `server/market/radar.ts`: mercados en tendencia, la lectura que ven la persona y la IA.
- `shared/trend.ts` y `server/trend.ts`: simulador de Bitcoin, con precios de Binance y dinero simulado. No conoce el motor de órdenes ni debe conocerlo.
- `server/ai/`: proveedores, enrutador y agentes. `server/vault.ts`: cifrado.
- `server/pulse.ts`: interrupciones. `server/summary.ts`: resumen diario. `server/telegram.ts`: órdenes por chat, que solo consultan o paran. `server/export.ts`: operaciones para Excel.
- `server/migrations/`: una por cambio de esquema. Las publicadas no se editan; se agrega otra.
- `web/src/pages/`: una por módulo. `tests/fake.ts`: servicios ficticios, solo para las pruebas y para `scripts/demo.ts`.

## Reglas que no se rompen

1. Toda orden pasa por `engine.submit` y por `risk.evaluate`. Si falta un dato para revisar una regla, la regla no se cumple.
2. Una orden de resultado incierto nunca se repite: se busca leyendo. Solo se da por ejecutada con el número de operación del bróker.
3. BradTrade abre siempre en DEMO y con REAL bloqueada. Nada cambia de cuenta por su cuenta. El conector de cada entorno solo usa su tipo de saldo.
4. REAL solo admite modalidades con una operación ya cerrada en DEMO y la versión de estrategia autorizada.
5. Sin martingala: el monto nunca depende de haber perdido.
6. La IA lee, explica, propone o veta. En DEMO su opinión sobre las reglas del robot se anota, pero no las frena. No calcula indicadores, no ve claves ni sesiones y no tiene herramienta para enviar o aprobar. Puede sugerir reglas al robot; decide la medición.
   Por Telegram solo se consulta o se para: nunca se opera, se rearma ni se cambia de cuenta.
   El aprendizaje crea, activa y retira solo sus propias estrategias y solo en DEMO. No opera OTC ni reglas que perdieron en el historial, salvo la de práctica: la persona la pidió para ver operar al robot, va marcada, se puede apagar y sus resultados se muestran aparte. Lo que no ha demostrado ventaja nunca llega a REAL.
7. Las claves y la sesión no se escriben en claro, ni en registros, ni se devuelven a la interfaz.
8. El servidor escucha solo en `127.0.0.1` y no cierra procesos ajenos.
9. No se inventan precios, probabilidades ni resultados. Lo que no se sabe se muestra como desconocido.
10. Las pruebas usan los servicios ficticios, nunca los reales.

## Al cambiar algo

- El código corre con borrado de tipos: sin `enum`, sin propiedades en el constructor e importaciones con extensión `.ts`.
- Una estrategia usa solo datos hasta la vela que evalúa: la misma función sirve para operar y para las pruebas históricas. `tests/quant.test.ts` lo comprueba.
- Los mensajes de IQ Option no están documentados: valida cada campo en `parse.ts` y trata lo desconocido como error. El mismo dato llega en unidades distintas según el mensaje (`amount` en millonésimas, `sum` en dinero).
- La política de contenido prohíbe scripts y estilos en línea en el HTML.
- Textos en español, cortos y sin jerga. Verde y rojo son ganancia y pérdida; el turquesa de la marca es para acciones.
- Si cambia lo que ve la persona, actualiza `docs/` y `CHANGELOG.md`.
- Al repositorio no van datos reales, claves ni exportaciones.
- Termina con `npm run check`.
