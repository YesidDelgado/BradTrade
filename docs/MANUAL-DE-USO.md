# Manual de uso

## Primeros pasos en DEMO

**Inicio** te dice siempre qué sigue. En orden:

1. **Conectar.** Se abre una ventana aparte de Chrome o Edge. Entra con tu cuenta; la ventana se cierra sola. BradTrade no ve tu contraseña.
2. **Encender robot.** Desde ahí trabaja solo. Si tenías estrategias activas en DEMO, las apaga y te avisa.
3. **Mirar.** En la misma pantalla ves el resultado, los mercados en tendencia, lo que decide la IA y las operaciones.

![Inicio](assets/inicio.png)

Si pulsaste **Parar todo**, nada opera hasta que pulses **Rearmar y seguir** en el aviso rojo. Para dejar de operar sin alarma, usa **Apagar robot**.

## Mercados en tendencia

En **Mercados** están los pares principales, primero los que tienen tendencia y están más cerca de una entrada. No tienes que hacer nada: el robot mira lo mismo.

- **Sube**, **Baja** o **Sin tendencia** es la tendencia de fondo. Al lado, la de 5 minutos, 15 minutos y 1 hora.
- **Qué espera el robot:** casi siempre, un retroceso. La barra dice cuánto falta.
- Pulsa un par para ver su canal, soporte, resistencia y patrones.

## Cómo trabaja el robot

1. **Estudia.** Cada 30 minutos mide unas 230 reglas con casi 10 meses de precios de 27 pares. La primera vez tarda más, porque descarga el historial.
2. **Elige.** Solo opera, como máximo, 4 reglas que ganaron en los tres tramos del historial por separado. Si ninguna gana, no opera y sigue buscando.
3. **Espera la entrada.** Su regla principal busca una tendencia de fondo y un retroceso que ya se salió del canal; entra a favor de la tendencia. Dura 15 o 30 minutos.
4. **Consulta a la IA.** Recibe la tendencia, el canal, los niveles, los patrones y las noticias, y dice si está a favor o en contra, con su motivo. En DEMO queda anotado, pero no frena al robot: así se mide si la IA acierta.
5. **Opera en DEMO** con el monto y los límites de riesgo de DEMO.
6. **Cambia lo que falla.** Retira una regla si pierde con claridad tras 20 operaciones, si acumula una pérdida de 12 montos, si no gana al llegar a 100 o si deja de ganar en el historial.

**Ganar en el historial no asegura ganar.** Con tantas reglas medidas, alguna gana por suerte. Por eso el robot opera solo en DEMO y no marca una regla **Con evidencia** hasta que lo demuestre con al menos 100 operaciones y 99 % de certeza.

**¿Ya puedo pasar a REAL?** Lo dice **Inicio**, debajo del estado del robot: **Todavía no** o **Hay evidencia para REAL**. También llega en el resumen diario. Ni siquiera con evidencia está asegurado ganar, y BradTrade nunca cambia de cuenta solo.

**Cuántas y cuándo:** unas 6 al día en promedio, y habrá días sin ninguna. Casi 9 de cada 10 entradas salen entre 1 a. m. y 11 a. m. de Colombia, así que conviene dejar el equipo encendido en la noche, sin suspenderse. Solo puede entrar en punto, y cuarto, y media y menos cuarto. Operar más seguido, en 1 o 5 minutos, perdió en todas las mediciones.

### Operar seguido (práctica)

Viene encendido y se apaga en **Inicio**. Son dos reglas poco exigentes, una en los retrocesos de una tendencia y otra cuando el precio se aleja de su media, en opciones de 15 minutos. Entre las dos opera varias veces por hora para que veas el robot en acción. **No tiene ventaja:** en el historial acertó 50 % y necesita 53,5 %. Con 1 USD por operación, eso son unos 6 USD ficticios de pérdida al día. Aquí la IA opina y ordena las entradas, pero no las frena. En **Cómo va cada regla** ves sus resultados separados de los de la regla principal, que siempre tiene prioridad.

El detalle está en **Ajustes → Reglas y diario**. Mientras estudia, BradTrade usa cerca de 1 GB de memoria.

### A qué horas opera

IQ Option vende los pares reales de lunes a viernes, más o menos de 9 p. m. a 2:30 p. m., hora de Colombia. En las demás horas y los fines de semana espera, y dice cuándo abren. **Nunca opera OTC**: su precio lo pone el propio bróker. También se queda quieto si se cae la conexión, si se llega a un límite de riesgo o cerca de una noticia fuerte.

La IA también sugiere reglas para estudiar, con un tope de consultas al día. En REAL el robot no aprende ni cambia reglas.

### Otros mercados

En **Ajustes → Reglas y diario**. Una vez por semana, o cuando pulses **Estudiar**, mide las mismas familias de reglas en forex, cripto, acciones, índices y materias primas, con operaciones de un día a un mes. Ahí no hay pago fijo: se gana lo que se mueva el precio, menos lo que cobra IQ Option.

- **Entrar y salir** y **Mantener un año** son los costos, sobre lo invertido.
- **Antes de costos** y **Después** son la media por operación. Si la primera está cerca de cero, la regla no tiene ventaja; si la segunda es negativa, además cuesta dinero.
- Una regla no pasa solo porque el mercado haya subido: se descuenta esa tendencia.

**Es solo un estudio.** BradTrade no opera esos mercados.

## Simulador de Bitcoin

En **Ajustes → Simulador de Bitcoin**. Compra Bitcoin y Ethereum cuando su precio supera sus promedios de 20, 50, 100 y 200 días, y se pasa a dólares cuando cae. Decide una vez al día, a las 7 p. m. de Colombia. El dinero es simulado, los precios son reales y no se conecta a ninguna cuenta.

## Operaciones en Excel

En **Operaciones**, **Exportar a Excel** descarga todas las órdenes de la cuenta elegida. El archivo se abre con doble clic.

## Operar a mano

En **Ajustes → Operar a mano**, elige un instrumento, un monto pequeño y pulsa **Compra** o **Venta**. Verás la revisión de riesgo antes de enviar. Con una operación cerrada, esa modalidad queda comprobada.

![Operar a mano](assets/terminal.png)

## Elegir una estrategia

En **Pruebas históricas**, elige estrategia e instrumento y pulsa **Probar**. Mira sobre todo:

- **Fuera de muestra:** el 30 % final, que no se usó para ajustar.
- **Equilibrio:** el acierto mínimo para no perder. Con un pago del 85 % es 54,1 %.
- **Margen de error:** si incluye el equilibrio, el resultado puede ser azar.

**Comparar parámetros** ordena por el tramo de ajuste. Si una combinación gana ahí y pierde fuera, está sobreajustada. **Usar estos** guarda una versión nueva; REAL no cambia.

## Robot con tus estrategias

En DEMO el robot ya elige sus reglas. Para usar solo las tuyas, apágalo en **Inicio**; luego, en **Ajustes → Señales y modo**, activa una estrategia en DEMO, elige el modo e inicia el robot.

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
5. En **Ajustes → Cuentas**, habilitar la ejecución REAL con la misma frase.
6. Para el robot: autorizar una versión de la estrategia y activarla en REAL.

Se vuelve a bloquear al cerrar BradTrade, al cambiar de cuenta y con la parada de emergencia.

## Operación sin confirmar

Si IQ Option no responde, la operación queda **sin confirmar**: no se repite y se bloquean las nuevas. BradTrade la busca. En las digitales no puede reconocerla con certeza: revisa IQ Option y escribe el resultado desde el detalle en **Operaciones**.

## IA y agentes

Opcional. En **Ajustes → Inteligencia artificial** escribe tu clave y elige un modelo ágil y uno potente. Luego, en **Ajustes → Preguntar a la IA**, haz preguntas o pide informes. Ninguno ejecuta: el Execution Agent puede dejar una propuesta si le das ese permiso, y siempre la apruebas tú. Las señales del robot las revisa siempre; las de tus estrategias, solo si lo activas en **Señales y modo**.

## Avisos

Siempre quedan en la campana y en **Ajustes → Avisos**. Para recibirlos fuera, configura Telegram, Google Chat o correo y pulsa **Probar**.

- **Resumen diario:** llega a las 8 p. m., hora de Colombia, o a la que elijas. Si BradTrade estaba cerrado a esa hora, llega al abrirlo.
- **Interrupciones:** si el robot estaba en marcha y BradTrade se detuvo más de 10 minutos, al volver te dice desde cuándo y hasta cuándo.

### Escribirle al bot de Telegram

| Escribe | Qué hace |
| --- | --- |
| `/estado` | Saldo, resultado de hoy y qué está haciendo |
| `/resumen` | Las últimas 24 horas |
| `/parar` | Lo mismo que **Parar todo** |

Funciona con BradTrade abierto y solo desde tu chat privado con el bot. Para volver a operar hay que pulsar **Rearmar** en el equipo. Si `/parar` llega con más de 10 minutos de retraso, no se aplica y te lo dice. Se apaga en **Avisos → Telegram → Configurar**.

Usa un bot solo para BradTrade: Telegram no deja que dos programas lean los mensajes del mismo bot.
