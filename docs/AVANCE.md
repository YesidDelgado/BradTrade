# Avance y pendientes

Estado al 28 de diciembre de 2026.

## Comprobado

| Parte | Cómo se comprobó |
| --- | --- |
| Indicadores, estrategias y prueba histórica | Pruebas automáticas. Ninguna de las 8 estrategias mira velas futuras |
| Riesgo, órdenes, DEMO y REAL, robot, parada de emergencia | Pruebas automáticas contra un IQ Option ficticio, con caídas, silencio, rechazos, sesión vencida y respuestas dañadas |
| Inicio de sesión por ventana | Chrome real contra una página ficticia |
| Escáner, gráficos, noticias y calendario | Con datos públicos reales |
| Las 18 pantallas | Abiertas en Chrome, sin errores |
| Conexión con el servidor de IQ Option | Solo se abrió sin sesión y entregó su hora |

## Sin comprobar

| Parte | Qué hace falta |
| --- | --- |
| Sesión, saldo, instrumentos y velas de IQ Option | Que inicies sesión y pulses **Comprobar** |
| Órdenes turbo, binarias y digitales | Una operación pequeña en DEMO de cada tipo |
| Lectura de resultados e historial de IQ Option | Comparar esas operaciones con tu cuenta. Los nombres de algunos campos son supuestos |
| Pago de las digitales | Compararlo con el que muestra IQ Option |
| Claude, ChatGPT y demás proveedores de IA | Tu clave. Solo se probó un servicio ficticio compatible con OpenAI |
| Telegram, Google Chat y correo | Tus datos y el botón **Probar**. Telegram solo se probó contra un servicio ficticio |

Si IQ Option responde distinto a lo previsto, BradTrade no opera o deja la orden sin confirmar; no la da por buena.

## Límites conocidos

- Forex, cripto y CFD con margen solo se analizan. Sus órdenes no se habilitan porque no se han podido verificar.
- Una digital sin confirmar se resuelve a mano.
- El robot se detiene si el equipo se suspende.
- Con los ajustes iniciales, las 8 estrategias perdieron en el tramo final de una prueba con unos 10 días de Bitcoin (pago supuesto del 85 %). Ajústalas y compruébalas en DEMO.
