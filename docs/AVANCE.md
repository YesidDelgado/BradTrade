# Avance y pendientes

Estado al 30 de diciembre de 2026, versión 2.1.1.

## Comprobado

| Parte | Cómo se comprobó |
| --- | --- |
| Indicadores, estrategias y prueba histórica | Pruebas automáticas. Ninguna de las 10 reglas mira velas futuras |
| Riesgo, órdenes, DEMO y REAL, robot, aprendizaje, parada de emergencia | Pruebas automáticas contra un IQ Option ficticio, con caídas, silencio, rechazos, sesión vencida y respuestas dañadas |
| Sesión, saldo, instrumentos y velas de IQ Option | Con una cuenta DEMO |
| Órdenes digitales, turbo de 1 minuto y binarias de 15 minutos | En DEMO: abrieron, cerraron y el resultado coincidió con el saldo |
| Saldo en pantalla | En DEMO: cambia al abrir y al cerrar cada operación |
| Laboratorio | Con precios de IQ Option: midió 221 reglas en 21 pares en unos 8 minutos, no aprobó ninguna y retiró las 3 que estaban a prueba |
| Robot 2.0.0 completo | En DEMO: encontró la señal, consultó a la IA, abrió la operación, leyó el resultado y el saldo coincidió. Solo con la regla de práctica: las principales aún no han operado |
| Estudio de otros mercados | Con precios y costos de IQ Option: 74 mercados, 1.080 combinaciones en unos 4 minutos. No aprobó ninguna y no envió órdenes |
| Un proveedor de IA | Propuso reglas al laboratorio |
| Telegram | En DEMO: Telegram aceptó el mensaje de apertura y el de cierre de una operación, y el resumen. La lectura de mensajes del bot conectó sin error |
| Órdenes por Telegram, resumen a su hora, interrupciones, exportación y demostración | Pruebas automáticas. La demostración, el archivo y las pantallas también se abrieron en Chrome |
| Las pantallas | Abiertas en Chrome, sin errores |

## Sin comprobar

| Parte | Qué hace falta |
| --- | --- |
| Que alguna regla gane | 100 operaciones en DEMO por regla, que tardan semanas |
| Cualquier orden en REAL | No se ha enviado ninguna |
| Los demás proveedores de IA | Tu clave. Solo se probaron contra un servicio ficticio compatible con OpenAI |
| Google Chat y correo | Tus datos y el botón **Probar** |
| `/estado`, `/resumen` y `/parar` con el Telegram real | Que los escribas a tu bot |
| Aviso de interrupción con un equipo real | Que el equipo se suspenda más de 10 minutos con el robot en marcha |

Si IQ Option responde distinto a lo previsto, BradTrade no opera o deja la orden sin confirmar; no la da por buena.

## Qué dicen los datos

Medido con precios de IQ Option desde el 3 de marzo de 2026, solo en las horas en que vende cada opción:

- De **5.184 variantes** en 30 pares, de 5 minutos a 4 horas y también apostando al revés, ninguna superó lo que explica el azar.
- Solo 51 ganaron en el tramo de ajuste, y 9 de ellas también en los dos siguientes. La mejor queda por debajo de lo que da la suerte sola con tantos intentos.
- Tampoco sirvió elegir por hora del día: las 25 combinaciones que mejor se vieron en la primera mitad perdieron un poco en la segunda.
- Las 3 reglas que el laboratorio 1.1.0 había aprobado con 3 meses de precios pierden con casi 10.
- En los OTC, todas las familias perdieron cerca de 7 u 8 % por operación. El robot no los opera.
- Las que siguen la tendencia o las rupturas son las peores. Las de regreso a la media, las menos malas.

Con un pago de 87 % hay que acertar más de 53,5 % solo para no perder. Ningún programa puede garantizar eso.

### La regla que usa el robot

El 29 de diciembre se midieron 371 combinaciones más: seguir la tendencia, líneas, patrones de velas y retrocesos, de 1 a 60 minutos, solo en pares reales y en horario de mercado.

- **Operar muy corto pierde.** Seguir la tendencia a 1 minuto acierta cerca de 43 %, y con líneas y patrones entre 42 y 47 %. Hacen falta 54,6 %.
- **Lo único que ganó en los tres tramos** fue esperar un retroceso agotado y entrar a favor de la tendencia, a 30 minutos, con canal de 100 velas y salida de 3 desviaciones:

| Tramo | 21 pares de siempre | 6 pares con dólar neozelandés |
| --- | --- | --- |
| Para elegir | 443 operaciones, 58,5 % | 135, 57,0 % |
| Comprobación | 279, 53,4 % | 101, 57,4 % |
| Final | 288, 54,5 % | 66, 66,7 % |

Hace falta 53,5 %. En total acierta 56,7 % en 1.312 operaciones, unas 6 al día. La versión más exigente, de 3,3 desviaciones, acierta 59,3 %, pero en menos de la mitad de operaciones, y en total gana menos.

- A favor: los pares neozelandeses no se usaron para encontrar la regla, y también ganó ahí.
- En contra: en índices y acciones no gana, y en metales y petróleo queda casi en cero. Si entra en cualquier vela de 5 minutos, en vez de cada cuarto de hora, pierde en los últimos meses.
- Casi 9 de cada 10 entradas salen entre 6 y 16 h UTC (1 a. m. a 11 a. m. en Colombia).

**No está demostrado que gane.** Se eligió entre cientos de intentos y la ventaja es pequeña: parte del resultado puede ser suerte. Lo decide DEMO con 100 operaciones.

### Un modelo que aprende de los precios

El 29 de diciembre se midió algo distinto a las reglas fijas: un modelo estadístico con 32 señales de los 21 pares a la vez, reentrenado cada 10 días y medido solo en precios que no había visto.

- A 5 minutos parecía ganar entre junio y septiembre: 55,5 % de acierto con un equilibrio cercano a 54,5 %.
- En los últimos 42 días de mercado ya no: 51,5 % en 2.543 entradas, y 49,5 % si la orden sale un minuto después.
- A 15, 30 y 60 minutos no ganó.

No se incluyó en BradTrade.

### ¿Se puede acertar 80 %?

El 30 de diciembre se buscó en los 27 pares, a 5, 15, 30 y 60 minutos: cerca de 2 millones de combinaciones de tres señales entre 16.

- 192 acertaron 80 % o más en la primera mitad del historial. **Esas mismas acertaron 50 % en la segunda.** Hacen falta entre 53 y 55 %.
- Con resultados al azar también salieron 127. El 80 % era suerte.
- Un modelo que junta todas las señales acertó entre 46 y 56 % en sus entradas más seguras, sin mantenerse de una duración a otra.

Una meta de 80 % no tiene respaldo en estos precios.

### Seguir la tendencia en cripto (Simulador de Bitcoin)

El 29 de diciembre se midió con precios diarios de Binance y 0,15 % de costo por movimiento. Las reglas se fijaron antes de ver el resultado.

| Bitcoin y Ethereum, por año | Robot | Comprar y no hacer nada |
| --- | --- | --- |
| Desde marzo de 2018 | +38,8 % | +13,4 % |
| Últimos 5 años | +15,2 % | -5,9 % |
| Peor caída | -48,8 % | -81,2 % |

Perdió 25 % en 2018 y 30 % en 2022. Bitcoin y Ethereum se eligieron sabiendo que sobrevivieron. Con las 10 monedas más negociadas de cada mes, incluidas las que ya no existen, perdió cerca de 12 % por año desde 2022. Por eso el robot solo usa esas dos y empieza con dinero simulado.

### Otros mercados

Medido con velas de 4 horas y de un día, desde 2013 en acciones, 2019 en forex, índices y materias primas, y 2021 en cripto, con los costos que IQ Option cobra hoy. **5.525 combinaciones, ninguna pasó el examen.**

| Grupo | Mercados | Media por operación antes de costos | Después |
| --- | --- | --- | --- |
| Forex | 21 | -0,002 % | -0,085 % |
| Índices | 11 | +0,004 % | -0,139 % |
| Materias primas | 10 | +0,045 % | -0,441 % |
| Acciones | 22 | +0,012 % | -0,485 % |
| Cripto | 10 | +0,065 % | -0,997 % |

El problema no son solo los costos: antes de restarlos, estas reglas casi no ganan nada. El estudio usa los costos de hoy para todo el pasado, no cuenta dividendos y solo mide mercados que aún existen.

## Límites conocidos

- Forex, cripto, acciones y CFD con margen solo se analizan. Sus órdenes no se habilitan porque no se han podido verificar.
- Una digital sin confirmar se resuelve a mano.
- El robot se detiene si el equipo se suspende.
- El robot vuelve a medir sobre un historial parecido. Por eso exige más con cada regla examinada, y aun así la prueba en DEMO es la que decide.
