# Instalación

BradTrade se instala y se ejecuta en tu propio equipo. No hay que desplegar nada en internet.

## Contenido

1. [Requisitos](#requisitos)
2. [Instalar](#instalar)
3. [Abrir y cerrar](#abrir-y-cerrar)
4. [Actualizar](#actualizar)
5. [Opciones](#opciones)
6. [Respaldar o cambiar de equipo](#respaldar-o-cambiar-de-equipo)
7. [Desinstalar](#desinstalar)
8. [Problemas comunes](#problemas-comunes)

## Requisitos

| Necesitas | Para qué |
| --- | --- |
| [Node.js](https://nodejs.org) 22.18 o más reciente | Ejecutar BradTrade. Compruébalo con `node --version` |
| [Git](https://git-scm.com) | Descargarlo y actualizarlo |
| Chrome o Edge | Iniciar sesión en IQ Option desde una ventana |
| Una cuenta de IQ Option (opcional) | Operar. Para analizar no hace falta |
| Una clave de API de IA (opcional) | Usar los agentes. Con [Ollama](https://ollama.com) no hace falta clave |

Se ha probado en Windows 11. El código contempla macOS y Linux, pero todavía no se ha probado en ellos. No hacen falta permisos de administrador ni cambiar políticas de Windows.

## Instalar

```bash
git clone https://github.com/YesidDelgado/BradTrade.git
cd BradTrade
npm install
npm start
```

La primera vez prepara la interfaz y puede tardar un poco. Después se abre el navegador.

En Windows, tras descargar la carpeta, basta con doble clic en `Iniciar-BradTrade.bat`.

Para conectar tu cuenta y hacer la primera operación en DEMO, sigue el [manual de uso](MANUAL-DE-USO.md).

## Abrir y cerrar

| | Windows | Terminal |
| --- | --- | --- |
| Abrir | `Iniciar-BradTrade.bat` | `npm start` |
| Cerrar | `Detener-BradTrade.bat` | `npm run stop` o Ctrl + C |

El robot trabaja mientras la ventana de la terminal esté abierta y el equipo encendido y sin suspender. Cerrar solo el navegador no lo detiene.

BradTrade usa el puerto 4870. Si está ocupado, toma el siguiente libre y no toca al otro programa.

## Actualizar

Usa `Actualizar-BradTrade.bat` o:

```bash
npm run update
npm start
```

Cierra BradTrade si está abierto, copia tus datos, descarga la última versión y la prepara. Tus datos viven fuera de esta carpeta. Si cambiaste el código y no lo guardaste en git, se detiene y te avisa.

## Opciones

Se definen como variables de entorno antes de abrirlo. Ninguna es obligatoria.

| Variable | Qué cambia | Por defecto |
| --- | --- | --- |
| `BRADTRADE_PORT` | Puerto preferido | `4870` |
| `BRADTRADE_DATA_DIR` | Carpeta de datos | `.bradtrade` en tu carpeta de usuario |
| `BRADTRADE_OPEN_BROWSER` | Con `0` no abre el navegador al iniciar | Lo abre |
| `BRADTRADE_BROWSER` | Ruta de Chrome o Edge si no lo encuentra | Se busca solo |
| `BRADTRADE_MASTER_KEY` | Clave maestra (32 bytes en base64) si no hay llavero en el sistema | Se guarda en el llavero |

En PowerShell:

```powershell
$env:BRADTRADE_PORT = "5000"
npm start
```

## Respaldar o cambiar de equipo

- **Copias automáticas:** una al día en `.bradtrade/respaldos`; se guardan las 14 más recientes. También puedes crear una en **Configuración**. No protegen si se daña el disco.
- **Restaurar una copia:** cierra BradTrade, borra `bradtrade.db-wal` y `bradtrade.db-shm` si existen, y reemplaza `bradtrade.db` por la copia con ese mismo nombre.
- **Otro equipo:** copiar `.bradtrade` no basta, porque la clave que descifra tus claves y sesiones está en el llavero del equipo original.

## Desinstalar

1. En **Conector IQ Option**, desconecta tus sesiones.
2. Cierra BradTrade.
3. Borra la carpeta `BradTrade` y, si no quieres conservar tu historial, también `.bradtrade` en tu carpeta de usuario.
4. Borra la entrada `bradtrade` del llavero del sistema (en Windows, *Administrador de credenciales*).

## Problemas comunes

| Qué pasa | Qué hacer |
| --- | --- |
| `git clone` dice *Repository not found* | Si el repositorio es privado, entra en GitHub con una cuenta que tenga acceso |
| PowerShell dice que la ejecución de scripts está deshabilitada | Usa `npm.cmd install` y `npm.cmd start`, o los archivos `.bat` |
| Error de sintaxis o de `node:sqlite` al iniciar | Tu Node.js es anterior a 22.18. Actualízalo |
| El navegador pide abrir BradTrade con Iniciar-BradTrade | Ábrelo otra vez con ese archivo o con `npm start`: cada navegador necesita la llave que entrega el inicio |
| No se abre la ventana de inicio de sesión | Instala Chrome o Edge, indica su ruta en `BRADTRADE_BROWSER` o usa **Pegar sesión** |
| La sesión de IQ Option venció | Vuelve a iniciar sesión en **Conector IQ Option** |
| "No se pudo usar el llavero del sistema" | Activa el llavero o define `BRADTRADE_MASTER_KEY`. Guárdala bien: sin ella no se abren los datos cifrados |
| "Falta la clave maestra en el llavero" | Se borró la entrada `bradtrade` del llavero. Lo cifrado no se puede recuperar: cambia el nombre de la carpeta de datos y empieza de nuevo |

Puedes crear una clave maestra con:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```
