<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-oscuro.svg">
    <img src="docs/assets/logo-claro.svg" alt="BradTrade" width="420">
  </picture>
</p>

<p align="center">
  <img alt="Node.js 22.18 o más reciente" src="https://img.shields.io/badge/Node.js-22.18%2B-339933?logo=nodedotjs&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-19-087EA4?logo=react&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-local-003B57?logo=sqlite&logoColor=white">
</p>

<p align="center"><b>Analiza mercados, prueba estrategias y opera en IQ Option desde tu equipo.<br>Ni el robot ni la IA pueden saltarse tus límites de riesgo.</b></p>

<p align="center">
  <a href="#instalar">Instalar</a> ·
  <a href="#primeros-pasos">Primeros pasos</a> ·
  <a href="#qué-hace">Qué hace</a> ·
  <a href="#protecciones">Protecciones</a> ·
  <a href="#comandos">Comandos</a> ·
  <a href="#documentación">Documentación</a> ·
  <a href="#privacidad">Privacidad</a>
</p>

![Inicio de BradTrade con datos de demostración](docs/assets/inicio.png)

> [!WARNING]
> **Puedes perder todo lo que inviertas.** BradTrade no da asesoría financiera ni garantiza ganancias. No es un producto de IQ Option.

> [!IMPORTANT]
> **Ninguna estrategia ha demostrado ganar.** De más de 5.500 variantes de reglas medidas con casi 10 meses de precios de IQ Option, ninguna superó con claridad lo que explica el azar. El robot usa la que mejor resistió, y falta comprobarla en DEMO. Tampoco ninguna de 5.525 combinaciones en forex, cripto, acciones, índices y materias primas, con años de precios y sus costos. La conexión y las órdenes ya se comprobaron en DEMO; en REAL no se ha enviado ninguna. El detalle está en [Avance y pendientes](docs/AVANCE.md).

## Instalar

BradTrade funciona en tu equipo: no necesita servidor ni nube. Requiere [Node.js](https://nodejs.org) 22.18 o más reciente, [Git](https://git-scm.com) y Chrome o Edge.

```bash
git clone https://github.com/YesidDelgado/BradTrade.git
cd BradTrade
npm install
npm start
```

El navegador se abre solo.

¿Quieres verlo antes de conectar una cuenta? `npm run demo` lo abre con datos inventados, que se borran al cerrar.

La guía completa, con los problemas comunes, está en [docs/INSTALACION.md](docs/INSTALACION.md).

## Primeros pasos

1. **Explora sin conectar nada.** En **Ajustes**, el escáner, los gráficos y las pruebas históricas funcionan con precios públicos de criptomonedas.
2. **Conecta IQ Option.** En **Inicio**, pulsa **Conectar** y luego **Iniciar sesión**. BradTrade no ve tu contraseña.
3. **Pulsa Comprobar.** Revisa la conexión sin enviar órdenes. Si algo sale en rojo, no operes.
4. **Enciende el robot** desde **Inicio**. Analiza, consulta a la IA, opera en DEMO y cambia lo que falla, sin que tengas que aprobar nada.
5. **Mira los resultados** en **Inicio** y **Operaciones**.

## Qué hace

| Grupo | Sección | Para qué |
| --- | --- | --- |
| Principal | Inicio | Qué está pasando, el paso que sigue, saldo y límites del día |
| | Mercados en tendencia | Hacia dónde va cada par, su canal, sus patrones y qué tan cerca está de una entrada |
| | Robot | Estudia, espera la entrada, consulta a la IA y opera solo en DEMO. Nunca usa OTC y solo opera reglas que ganaron en el historial |
| | Operaciones y Resultados | Cada orden con su motivo, exportable a Excel, y el resultado por estrategia, instrumento y hora |
| | Límites de riesgo | Monto, pérdidas máximas, horarios e instrumentos permitidos |
| | Avisos | En la aplicación, Telegram, Google Chat y correo, con un resumen diario |
| Ajustes, avanzado | Operar a mano | Hasta 4 gráficos con indicadores y operación manual |
| | Escáner | Compara los mercados abiertos por condiciones técnicas |
| | Señales y modo | Opera tus propias estrategias en modo manual, asistido, semiautónomo o autónomo |
| | Estrategias y Pruebas históricas | 10 reglas de entrada, medidas con velas que no se usaron para ajustarlas |
| Información | Horarios y eventos, Noticias | Sesiones de mercado, eventos económicos y titulares |
| | Preguntar a la IA | 8 agentes que explican, proponen o frenan. Ninguno envía órdenes |
| Ajustes | Cuentas e IQ Option | DEMO y REAL por separado, sesión y comprobación de la conexión |
| | Inteligencia artificial | Claude, ChatGPT, Gemini, DeepSeek, Mistral, Grok, Groq, OpenRouter, Ollama u otro compatible |
| | Registro y Aplicación | Registro de cambios, datos y copias de seguridad |

![Gráfico para operar a mano, con datos de demostración](docs/assets/terminal.png)

![Escáner de mercados](docs/assets/escaner.png)

## Protecciones

- **Siempre abre en DEMO.** REAL empieza bloqueada y exige varios pasos y una frase de confirmación.
- **DEMO y REAL no se mezclan.** Cada una tiene su propia conexión y solo usa su saldo.
- **Toda orden pasa por las reglas de riesgo.** Si falta un dato, no se envía.
- **Nada se repite a ciegas.** Una orden sin respuesta queda sin confirmar y frena las siguientes.
- **Sin martingala.** El monto nunca sube por haber perdido.
- **Parar todo** corta las órdenes nuevas y sigue activo aunque reinicies. También desde Telegram, con `/parar`.

Forex, cripto, acciones y CFD con margen son solo para análisis: BradTrade no envía esas órdenes.

## Comandos

| Comando | Qué hace |
| --- | --- |
| `npm start` | Abre BradTrade. Si ya estaba abierto, muestra su ventana |
| `npm run stop` | Lo cierra |
| `npm run demo` | Lo abre con datos inventados, que se borran al cerrar |
| `npm run update` | Copia tus datos y descarga la última versión |
| `npm run dev` | Modo desarrollo |
| `npm run check` | Busca claves, revisa tipos, ejecuta las pruebas y compila |
| `npm run scan` | Busca claves y archivos personales antes de subir a git |

## Carpetas

| Carpeta | Contenido |
| --- | --- |
| `server/` | Servidor local: IQ Option, riesgo, ejecución, robot e IA |
| `web/` | Interfaz |
| `shared/` | Tipos, indicadores y estrategias |
| `scripts/` | Abrir, cerrar, actualizar y revisar |
| `tests/` | Pruebas, con servicios ficticios |
| `docs/` | Guías |

## Documentación

- [Instalación](docs/INSTALACION.md): requisitos, actualizar, respaldar y resolver problemas.
- [Manual de uso](docs/MANUAL-DE-USO.md): de la primera operación en DEMO hasta REAL, paso a paso.
- [Seguridad y datos](docs/SEGURIDAD-Y-DATOS.md): qué se guarda, qué sale de tu equipo y qué dicen los términos de IQ Option.
- [Arquitectura](docs/ARQUITECTURA.md): cómo está hecho por dentro.
- [Avance y pendientes](docs/AVANCE.md): qué está comprobado y qué falta.
- [Contribuir](CONTRIBUTING.md): cómo cambiarlo y subir los cambios.
- [Cambios](CHANGELOG.md): qué trae cada versión.

## Privacidad

Funciona solo en `127.0.0.1`. Las claves y la sesión se guardan cifradas en tu carpeta de usuario, fuera de este repositorio. No hay telemetría.

IQ Option no ofrece una API pública y sus términos dicen que usar un robot externo es bajo tu propio riesgo. Usa solo tu propia cuenta.
