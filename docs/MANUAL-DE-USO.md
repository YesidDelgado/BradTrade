# Manual de uso

## Primeros pasos en DEMO

1. **Conector IQ Option → Iniciar sesión.** Se abre una ventana aparte de Chrome o Edge. Entra con tu cuenta; la ventana se cierra sola. BradTrade no ve tu contraseña.
2. **Comprobar.** Prueba en vivo cada lectura que usa BradTrade. No envía órdenes. Si algo sale en rojo, no operes todavía.
3. **Riesgo.** Revisa los límites de DEMO y guárdalos.
4. **Terminal.** Elige un instrumento, un monto pequeño y pulsa **Compra** o **Venta**. Verás la revisión de riesgo antes de enviar.
5. Espera el resultado y compáralo con tu historial en IQ Option. Con una operación cerrada, esa modalidad queda comprobada.

![Terminal](assets/terminal.png)

## Elegir una estrategia

En **Pruebas históricas**, elige estrategia e instrumento y pulsa **Probar**. Mira sobre todo:

- **Fuera de muestra:** el 30 % final, que no se usó para ajustar.
- **Equilibrio:** el acierto mínimo para no perder. Con un pago del 85 % es 54,1 %.
- **Margen de error:** si incluye el equilibrio, el resultado puede ser azar.

**Comparar parámetros** ordena por el tramo de ajuste. Si una combinación gana ahí y pierde fuera, está sobreajustada. **Usar estos** guarda una versión nueva; REAL no cambia.

## Robot

Activa una estrategia en DEMO, elige el modo e inicia el robot.

| Modo | Qué hace |
| --- | --- |
| Manual | Muestra señales, no opera |
| Asistido | Propone; tú apruebas cada operación antes de que venza |
| Semiautónomo | Opera solo con los instrumentos y estrategias que elegiste en Riesgo |
| Autónomo | Opera con toda estrategia activa, dentro de los límites |

Evalúa cada estrategia una vez por vela cerrada. **Parar todo** corta las órdenes nuevas en DEMO y REAL y sigue activo aunque reinicies, hasta que pulses **Rearmar**. Las opciones ya abiertas no se pueden cancelar: se vigilan hasta su cierre.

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

Si IQ Option no responde, la operación queda **sin confirmar**: no se repite y se bloquean las nuevas. BradTrade la busca. En las digitales no puede reconocerla con certeza: revisa IQ Option y escribe el resultado desde el detalle en **Historial**.

## IA y agentes

Opcional. En **Proveedores de IA** escribe tu clave y elige un modelo ágil y uno potente. Luego, en **Agentes**, haz preguntas o pide informes. Ninguno ejecuta: el Execution Agent puede dejar una propuesta si le das ese permiso, y siempre la apruebas tú. Con el veto activado, la IA puede frenar una orden automática; si no responde a tiempo, deciden las reglas.

## Avisos

Siempre quedan en **Avisos**. Para recibirlos fuera, configura Telegram, Google Chat o correo y pulsa **Probar**.
