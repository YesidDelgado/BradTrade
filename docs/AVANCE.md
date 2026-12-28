# Avance y pendientes

Estado al 28 de diciembre de 2026, versión 1.1.0.

## Comprobado

| Parte | Cómo se comprobó |
| --- | --- |
| Indicadores, estrategias y prueba histórica | Pruebas automáticas. Ninguna de las 9 reglas mira velas futuras |
| Riesgo, órdenes, DEMO y REAL, robot, laboratorio, parada de emergencia | Pruebas automáticas contra un IQ Option ficticio, con caídas, silencio, rechazos, sesión vencida y respuestas dañadas |
| Sesión, saldo, instrumentos y velas de IQ Option | Con una cuenta DEMO |
| Órdenes digitales, turbo de 1 minuto y binarias de 15 minutos | En DEMO: abrieron, cerraron y el resultado coincidió con el saldo |
| Saldo en pantalla | En DEMO: cambia al abrir y al cerrar cada operación |
| Laboratorio | En DEMO: leyó el historial, midió 221 reglas en unos 2 minutos y puso 2 a prueba |
| Un proveedor de IA | Propuso reglas al laboratorio |
| Las 19 pantallas | Abiertas en Chrome, sin errores |

## Sin comprobar

| Parte | Qué hace falta |
| --- | --- |
| Que alguna regla gane | Las pruebas del laboratorio: 100 operaciones por regla, que tardan días o semanas |
| Cualquier orden en REAL | No se ha enviado ninguna |
| Los demás proveedores de IA | Tu clave. Solo se probaron contra un servicio ficticio compatible con OpenAI |
| Telegram, Google Chat y correo | Tus datos y el botón **Probar** |

Si IQ Option responde distinto a lo previsto, BradTrade no opera o deja la orden sin confirmar; no la da por buena.

## Qué dicen los datos

Medido con precios de IQ Option desde el 3 de marzo de 2026, solo en las horas en que vende cada opción:

- De **1.452 reglas**, ninguna superó lo que explica el azar una vez corregido por la cantidad de intentos.
- De las 40 mejores en el tramo de ajuste, solo 7 ganaron después.
- En los OTC, todas las familias perdieron cerca de 7 u 8 % por operación. El laboratorio no los usa.
- Las que siguen la tendencia o las rupturas son las peores. Las de regreso a la media, las menos malas.

Con un pago de 87 % hay que acertar más de 53,5 % solo para no perder. Ningún programa puede garantizar eso.

## Límites conocidos

- Forex, cripto y CFD con margen solo se analizan. Sus órdenes no se habilitan porque no se han podido verificar.
- Una digital sin confirmar se resuelve a mano.
- El robot y el laboratorio se detienen si el equipo se suspende.
- El laboratorio vuelve a medir sobre un historial parecido. Cuantos más estudios hace, más fácil es que una regla pase por suerte; la prueba en DEMO es la que decide.
