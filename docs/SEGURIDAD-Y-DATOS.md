# Seguridad y datos

## Qué se guarda y cómo

- La sesión de IQ Option, las claves de IA y las de avisos se cifran con AES-256-GCM. La clave maestra está en el Administrador de credenciales de Windows.
- Tu contraseña de IQ Option no pasa por BradTrade: la escribes en la página de IQ Option.
- La interfaz solo recibe si una clave existe, nunca su valor.
- Los datos de mercado, órdenes y auditoría se guardan sin cifrar en tu carpeta de usuario.

## Quién puede entrar

- El servidor escucha solo en `127.0.0.1`. Nadie más en tu red puede abrirlo.
- Exige una llave que llega con el enlace de inicio y queda en una cookie de este sitio. Rechaza otros dominios y peticiones de otras páginas.
- Por Telegram solo se puede consultar y parar, desde el chat privado que configuraste. Quien tenga tu Telegram abierto puede ver tu saldo y parar el robot, pero no operar, rearmar ni pasar a REAL.
- Un programa que ya corra con tu usuario de Windows podría leer lo mismo que tú. Mantén el equipo protegido.

## Qué sale de tu equipo

| Destino | Qué recibe |
| --- | --- |
| IQ Option | Tu sesión, lecturas y órdenes |
| Binance (datos públicos) | Qué precios se consultan |
| Fuentes de noticias y calendario | Una lectura cada 10 minutos |
| Proveedor de IA que conectes | Tu pregunta y datos de mercado, estrategias, límites y operaciones. El laboratorio le envía mediciones de reglas, hasta el tope diario que fijes. Nunca claves ni sesiones |
| Canal de avisos que actives | El texto del aviso, con resultados y saldo en el resumen. En Telegram, también las respuestas a lo que escribas |

## Protección de las órdenes

- Cada entorno tiene su propia conexión y solo usa su tipo de saldo, que se vuelve a leer antes de cada orden.
- Cada orden tiene una clave única: la misma señal no puede operar dos veces.
- Una orden sin respuesta no se repite.
- Si falta el precio, el pago, el saldo o el calendario económico, no se envía.

## IQ Option

IQ Option no ofrece una API pública. BradTrade usa la misma conexión que su página. Sus términos (actualizados el 21 de octubre de 2026) dicen, entre otras cosas:

- Cláusula 4.7: usar un robot externo es bajo tu propio riesgo.
- Cláusula 15.4: prohíbe conectarse con VPN o desde otro país, y sanciona el software abusivo de alta frecuencia.
- Solo se permite una cuenta por persona.

BradTrade limita y espacia sus lecturas, pero no puede garantizar que IQ Option acepte su uso. Lee los términos vigentes y usa solo tu propia cuenta.
