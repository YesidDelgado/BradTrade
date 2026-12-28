# Cambios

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
- Accesos de Windows para abrir, detener y actualizar.
