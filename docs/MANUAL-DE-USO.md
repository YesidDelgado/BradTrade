# Manual de uso

## Primeros pasos en DEMO

**Inicio** te dice siempre qué sigue. En orden:

1. **Conectar.** Se abre una ventana aparte de Chrome o Edge. Entra con tu cuenta; la ventana se cierra sola. BradTrade no ve tu contraseña.
2. **Encender laboratorio.** Desde ahí trabaja solo. Si tenías estrategias activas en DEMO, las apaga y te avisa.
3. **Mirar.** En **Laboratorio** ves qué midió, qué está probando y por qué retiró algo.

![Inicio](assets/inicio.png)

Si pulsaste **Parar todo**, Inicio te muestra **Rearmar**. Nada opera hasta entonces.

## Laboratorio

Repite este ciclo mientras BradTrade esté abierto:

1. **Estudia.** Mide unas 200 reglas con meses de precios de 12 pares, solo en las horas en que IQ Option vende esas opciones.
2. **Filtra.** Elige con la primera mitad del historial y exige ganar también en los dos cuartos siguientes, que no se usaron para elegir.
3. **Prueba en DEMO.** Hasta 3 reglas a la vez, con el monto y los límites de riesgo de DEMO.
4. **Decide.** Retira una regla si pierde con claridad tras 20 operaciones, si acumula una pérdida de 12 montos o si no gana al llegar a 100. Solo la marca **Con evidencia** si el acierto supera el equilibrio con margen.

Estudia cada 6 horas si hay reglas a prueba y cada hora si no hay ninguna. **Pueden pasar horas sin operar.** Es lo correcto: operar sin una regla que lo justifique solo gasta saldo.

Pasar el estudio no significa que la regla gane: al medir cientos, alguna pasa por suerte. Por eso existe la prueba en DEMO.

La IA puede sugerir reglas, con un tope de consultas al día. Con 0 no la usa. En REAL el laboratorio no hace nada.

## Operar a mano

En **Más herramientas → Terminal**, elige un instrumento, un monto pequeño y pulsa **Compra** o **Venta**. Verás la revisión de riesgo antes de enviar. Con una operación cerrada, esa modalidad queda comprobada.

![Terminal](assets/terminal.png)

## Elegir una estrategia

En **Pruebas históricas**, elige estrategia e instrumento y pulsa **Probar**. Mira sobre todo:

- **Fuera de muestra:** el 30 % final, que no se usó para ajustar.
- **Equilibrio:** el acierto mínimo para no perder. Con un pago del 85 % es 54,1 %.
- **Margen de error:** si incluye el equilibrio, el resultado puede ser azar.

**Comparar parámetros** ordena por el tramo de ajuste. Si una combinación gana ahí y pierde fuera, está sobreajustada. **Usar estos** guarda una versión nueva; REAL no cambia.

## Robot con tus estrategias

El laboratorio ya maneja el robot en DEMO. Para usar tus propias reglas, apágalo; luego activa una estrategia en DEMO, elige el modo e inicia el robot.

| Modo | Qué hace |
| --- | --- |
| Manual | Muestra señales, no opera |
| Asistido | Propone; tú apruebas cada operación antes de que venza |
| Semiautónomo | Opera solo con los instrumentos y estrategias que elegiste en Límites de riesgo |
| Autónomo | Opera con toda estrategia activa, dentro de los límites |

Evalúa cada estrategia una vez por vela cerrada, y solo si la opción puede durar lo mismo que en la prueba histórica. No abre dos operaciones a la vez con la misma divisa. **Parar todo** corta las órdenes nuevas en DEMO y REAL y sigue activo aunque reinicies, hasta que pulses **Rearmar**. Las opciones ya abiertas no se pueden cancelar: se vigilan hasta su cierre.

## Pasar a REAL

BradTrade abre siempre en DEMO. Para operar en REAL hacen falta todos estos pasos:

1. Conectar la sesión REAL en el conector.
2. Cambiar el entorno a REAL y escribir `OPERAR EN REAL`.
3. Guardar los límites de REAL.
4. Tener la modalidad comprobada en DEMO.
5. En **Cuentas**, habilitar la ejecución REAL con la misma frase.
6. Para el robot: autorizar una versión de la estrategia y activarla en REAL.

Se vuelve a bloquear al cerrar BradTrade, al cambiar de cuenta y con la parada de emergencia.

## Operación sin confirmar

Si IQ Option no responde, la operación queda **sin confirmar**: no se repite y se bloquean las nuevas. BradTrade la busca. En las digitales no puede reconocerla con certeza: revisa IQ Option y escribe el resultado desde el detalle en **Operaciones**.

## IA y agentes

Opcional. En **Proveedores de IA** escribe tu clave y elige un modelo ágil y uno potente. Luego, en **Agentes**, haz preguntas o pide informes. Ninguno ejecuta: el Execution Agent puede dejar una propuesta si le das ese permiso, y siempre la apruebas tú. Con el veto activado, la IA puede frenar una orden automática; si no responde a tiempo, deciden las reglas.

## Avisos

Siempre quedan en **Avisos**. Para recibirlos fuera, configura Telegram, Google Chat o correo y pulsa **Probar**.
