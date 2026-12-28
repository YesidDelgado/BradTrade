# Avance y pendientes

Estado al 28 de diciembre de 2026, versión 1.3.0.

## Comprobado

| Parte | Cómo se comprobó |
| --- | --- |
| Indicadores, estrategias y prueba histórica | Pruebas automáticas. Ninguna de las 9 reglas mira velas futuras |
| Riesgo, órdenes, DEMO y REAL, robot, laboratorio, parada de emergencia | Pruebas automáticas contra un IQ Option ficticio, con caídas, silencio, rechazos, sesión vencida y respuestas dañadas |
| Sesión, saldo, instrumentos y velas de IQ Option | Con una cuenta DEMO |
| Órdenes digitales, turbo de 1 minuto y binarias de 15 minutos | En DEMO: abrieron, cerraron y el resultado coincidió con el saldo |
| Saldo en pantalla | En DEMO: cambia al abrir y al cerrar cada operación |
| Laboratorio | Con precios de IQ Option: midió 221 reglas en 21 pares en unos 8 minutos, no aprobó ninguna y retiró las 3 que estaban a prueba |
| Estudio de otros mercados | Con precios y costos de IQ Option: 74 mercados, 1.080 combinaciones en unos 4 minutos. No aprobó ninguna y no envió órdenes |
| Un proveedor de IA | Propuso reglas al laboratorio |
| Telegram | En DEMO: Telegram aceptó el mensaje de apertura y el de cierre de una operación, y el resumen. La lectura de mensajes del bot conectó sin error |
| Órdenes por Telegram, resumen a su hora, interrupciones, exportación y demostración | Pruebas automáticas. La demostración, el archivo y las pantallas también se abrieron en Chrome |
| Las 19 pantallas | Abiertas en Chrome, sin errores |

## Sin comprobar

| Parte | Qué hace falta |
| --- | --- |
| Que alguna regla gane | Las pruebas del laboratorio: 100 operaciones por regla, que tardan días o semanas |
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
- En los OTC, todas las familias perdieron cerca de 7 u 8 % por operación. El laboratorio no los usa.
- Las que siguen la tendencia o las rupturas son las peores. Las de regreso a la media, las menos malas.

Con un pago de 87 % hay que acertar más de 53,5 % solo para no perder. Ningún programa puede garantizar eso.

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
- El robot y el laboratorio se detienen si el equipo se suspende.
- El laboratorio vuelve a medir sobre un historial parecido. Por eso exige más con cada regla examinada, y aun así la prueba en DEMO es la que decide.
