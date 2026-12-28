# Cambios

## 1.3.0 (28 de diciembre de 2026)

**Laboratorio**

- Nuevo estudio de **otros mercados**: forex, cripto, acciones, índices y materias primas, con operaciones de un día a un mes, años de precios y los costos que cobra IQ Option. Solo mide: no envía órdenes.
- El examen es más difícil de pasar por suerte: cuenta cuántas reglas se han examinado antes con casi los mismos precios y, a más intentos, más exige. Muestra lo que logró cada regla y lo que se le pedía.
- Estudia una vez al día en vez de cada 6 horas.

**Avisos**

- **Resumen diario**, a las 8 p. m. o a la hora que elijas: qué estudió, si operó, cuánto ganó o perdió y, si no hizo nada, por qué.
- **Aviso de interrupción**: si el equipo se suspendió o BradTrade se cerró con el robot en marcha, dice desde cuándo y hasta cuándo.
- **Telegram en los dos sentidos**: escribe `/estado`, `/resumen` o `/parar` a tu bot. Solo atiende tu chat privado y no puede operar ni rearmar.
- Un aviso que no salió por falta de internet se intenta de nuevo.

**Operaciones**

- **Exportar a Excel** todas las órdenes.

**Instalación**

- `npm run demo` abre una demostración con datos inventados, sin cuenta. Al cerrarla se borra.

## 1.2.0 (28 de diciembre de 2026)

**Laboratorio**

- El examen usa casi 10 meses de precios en vez de 3, siempre con los mismos 21 pares. Antes los mercados cambiaban con la hora y cada estudio decía algo distinto.
- Las reglas que ya están a prueba se examinan con todo ese historial. La que pierde se retira ese mismo día, sin esperar 100 operaciones.
- Para pasar no basta con ganar por poco: la ganancia debe superar su margen de error en la mitad que no se usó para elegir.
- Dice si está **Operando**, **En espera** o **Detenido**, por qué y a qué hora abre su próximo mercado. Antes decía "Encendido" aunque nada operara.
- Estudia cada 6 horas. Repetirlo más seguido solo daba más ocasiones de acertar por suerte.
- Lo que retira sale de **Estrategias** y queda en su historia.

**Interfaz**

- **Rearmar** ya no aparece en el sitio de **Parar todo**: un doble clic volvía a detener todo. Ahora está en el aviso rojo y, con el laboratorio encendido, también reanuda el robot.

**Instalación**

- La guía usa solo comandos de `npm`. Los accesos `.bat` son personales y ya no van en el repositorio.

**Datos**

- La copia diaria ya no guarda las velas, que se vuelven a descargar. Ocupa mucho menos.

## 1.1.0 (28 de diciembre de 2026)

**Laboratorio**

- Nueva sección que trabaja sola en DEMO: mide cientos de reglas con meses de precios de IQ Option, pone a prueba las que pasan, retira las que fallan y lo anota en un diario. Nunca usa la cuenta REAL.
- La IA puede proponer reglas, con un tope diario. Decide la medición, no la IA.
- Nueva regla de entrada: Regreso a la media.

**Interfaz**

- Inicio dice qué está pasando y cuál es el paso que sigue.
- El menú muestra lo de todos los días; el resto está en **Más herramientas**.
- El saldo se actualiza al abrir y al cerrar cada operación, y dice hace cuánto se leyó.

**Correcciones**

- Las operaciones del robot duran lo mismo que en la prueba histórica. Antes una de 15 minutos podía durar 5.
- El robot no abre dos operaciones a la vez que dependan de la misma divisa.
- El resultado de turbo y binarias se leía en otra unidad y podía mostrar una pérdida enorme que no existió. Además, un resultado imposible ya no se anota.
- Una orden sin confirmar en turbo o binaria se busca por su monto real.
- Calcular los resultados ya no frena la aplicación cuando hay muchas operaciones.
- En modo autónomo ya no llega un aviso por cada señal, solo por cada operación.
- Una sola lectura perdida ya no corta la conexión con IQ Option.
- La prueba histórica solo cuenta las horas en que IQ Option vende la opción.
- Los mercados de IQ Option aparecen en cuanto conecta, sin esperar un minuto.
- En DEMO, los límites iniciales permiten hasta 100 operaciones al día y 10 pérdidas seguidas. Si ya habías guardado los tuyos, no cambian.

## 1.0.0 (28 de diciembre de 2026)

Primera versión.

- Conector de IQ Option por sesión propia, con cuentas DEMO y REAL separadas, reconexión y aviso de sesión vencida.
- Motor de ejecución que registra antes de enviar, no repite órdenes inciertas y solo confirma con la respuesta del bróker.
- Gestor de riesgo con más de 20 reglas fijas, bloqueo de REAL y parada de emergencia.
- Robot con cuatro modos: manual, asistido, semiautónomo y autónomo.
- Ocho estrategias con versiones, prueba histórica, tramo fuera de muestra, walk-forward y comparación de parámetros.
- Escáner, terminal con hasta cuatro gráficos, calendario de mercados y noticias.
- Diez proveedores de IA con enrutador, y ocho agentes que solo leen, proponen o vetan.
- Avisos en la aplicación, Telegram, Google Chat y correo.
- Rendimiento, historial, auditoría y copia diaria.
