# Instalación

Alendly se instala como un paquete en un proyecto tuyo. Ahí quedan solo tus archivos: la marca, los textos y la dirección de la agenda. El código no se copia ni se toca, y una versión nueva entra cambiando un número.

Necesitas Node 22.19 o más nuevo y estas cuentas:

- una de Cloudflare, con el dominio donde vivirá la agenda;
- una de [Supabase](https://supabase.com), para la base de datos;
- una de Google, de Gmail o de Google Workspace, que es la dueña del calendario y abre el panel;
- una de [Resend](https://resend.com), para los correos.

Las cuatro tienen plan gratuito, y un consultorio cabe en ellas: ver [Límites](#límites-del-plan-gratuito).

## 1. Empezar

En la carpeta donde vivirá la agenda, que puede ser una dentro del repositorio de tu sitio:

```sh
mkdir agenda && cd agenda
npm init -y
npm install https://github.com/deicide696/alendly/releases/download/v0.1.0-rc.2/alendly-0.1.0-rc.2.tgz
npx alendly init
npx alendly dev
```

`npm init -y` va primero aunque tu sitio ya tenga un `package.json`: sin él, npm instalaría en la carpeta de arriba. Si `npm audit` muestra avisos de `ws`, vienen de Wrangler, la herramienta de Cloudflare, y solo están en el computador que publica: no llegan a la agenda.

`init` deja los archivos de una agenda de ejemplo, y no toca los que ya existan:

| Archivo                        | Qué es                                                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| `alendly.json`, `logo.svg`     | La agenda: marca, textos, tipos de cita y privacidad. Mira [Configuración](configuracion.md) |
| `deploy.json`                  | Dónde se publica. No lleva ninguna llave                                                     |
| `.github/workflows/agenda.yml` | La revisa en cada pull request y la publica cuando cambian sus archivos en `main`            |
| `.github/workflows/copia.yml`  | Guarda una [copia](#copias) de la base cada día                                              |
| `.gitignore`                   | Lo que no va al repositorio                                                                  |

`dev` la abre en http://localhost:8787, sin ninguna cuenta: la base de datos corre en tu computador, y Google y el correo son simulados. En el Google de prueba está la cuenta que abre tu panel. Cambia `alendly.json` y vuelve a correrlo hasta que la agenda sea la tuya.

Guarda la carpeta en un repositorio privado, con `package-lock.json`.

## 2. La base de datos

### Gratis o Pro

Alendly es el mismo en los dos planes de Supabase, y pasar de uno a otro se hace en Supabase, sin tocar la agenda.

|                                                                          | Gratis                                       | Pro                                     |
| ------------------------------------------------------------------------ | -------------------------------------------- | --------------------------------------- |
| [Precio](https://supabase.com/pricing)                                   | US$0                                         | Desde US$25 al mes                      |
| [Copias de seguridad](https://supabase.com/docs/guides/platform/backups) | Ninguna: las haces tú, ver [Copias](#copias) | Una diaria, guardada 7 días             |
| [Pausa](https://supabase.com/docs/guides/platform/free-project-pausing)  | Después de 7 días casi sin uso               | Nunca                                   |
| Espacio                                                                  | 500 MB                                       | 8 GB                                    |
| Proyectos activos                                                        | 2 por persona                                | Uno incluido, los demás se pagan aparte |

La pausa no debería llegar: Alendly consulta la base cada minuto, y según Supabase bastan unas pocas consultas al día. Si te escriben que el proyecto se va a pausar, algo dejó de correr. Con la base en pausa la agenda dice que no está disponible, y se reactiva desde el panel de Supabase.

### Crear el proyecto

1. En Supabase, crea un proyecto en una **región específica**, cerca de quienes van a reservar: para Colombia, **East US (North Virginia)**. Una región general puede dejarlo en otro lugar, y después no se cambia.
2. En **Integrations › Data API**, apaga **Enable Data API**. Alendly no la usa, y sus tablas tampoco se ven por ahí.
3. En **Connect**, copia la cadena **Session pooler** y cambia `[YOUR-PASSWORD]` por la clave del proyecto. Es la primera llave, `DATABASE_URL`:

```sh
postgresql://postgres.REFERENCIA:CLAVE@SERVIDOR.pooler.supabase.com:5432/postgres
```

Lo demás lo hace Alendly al publicar: crea las tablas, le da al Worker un rol que solo lee y escribe filas, y prepara el Hyperdrive, que es como Cloudflare llega a la base.

## 3. Google

Un mismo cliente de Google sirve para tres cosas: que tú entres al panel, conectar tu calendario y que quien reserva pueda entrar sin escribir sus datos. Sin él, el panel no abre.

En [Google Cloud](https://console.cloud.google.com/):

1. Crea un proyecto y activa **Google Calendar API**.
2. Configura la pantalla de consentimiento:
   - En el nombre de la aplicación pon el nombre discreto de tu marca, sin la profesión. Lo ve quien entra con Google, y queda en la lista de aplicaciones de su cuenta. También ve el correo de asistencia.
   - Agrega estos permisos: `openid`, `userinfo.email`, `userinfo.profile`, `calendar.events.freebusy`, `calendar.events.owned` y `calendar.calendarlist.readonly`. Los tres del calendario solo se le piden al profesional.
   - Escoge **External** y publícala: tiene que decir **In production**.
3. Crea un cliente OAuth de tipo **Aplicación web** con estas dos direcciones de retorno:
   - `https://agenda.midominio.com/entrar`
   - `https://agenda.midominio.com/api/google/callback`
4. El identificador del cliente va en `deploy.json`. El secreto es la llave `GOOGLE_CLIENT_SECRET`.

Los otros dos [estados del proyecto](https://support.google.com/cloud/answer/15549945) no sirven aquí. En **Testing**, Google corta la conexión con el calendario a los siete días y la agenda deja de mostrar horarios. En el modo **Personal** solo entra la cuenta que creó el proyecto, así que nadie más podría usar Google para reservar, y no se puede deshacer.

Sin verificar el proyecto, Google le muestra una advertencia a quien conecta su calendario, una sola vez, y deja conectar [hasta 100 cuentas](https://support.google.com/cloud/answer/7454865). Entrar para reservar no pide el calendario: no lleva esa advertencia ni cuenta en ese límite. Mientras no verifiques la marca, Google puede mostrar tu dominio en lugar del nombre.

## 4. Correos

En Resend, verifica el dominio de `mail.from` y crea una llave que solo pueda enviar. Es `RESEND_API_KEY`.

## 5. Cloudflare

El dominio tiene que estar activo en tu cuenta. En **My Profile › API Tokens**, crea un token con estos permisos. Es `CLOUDFLARE_API_TOKEN`.

| Tipo    | Permiso          | Nivel | Para qué                        |
| ------- | ---------------- | ----- | ------------------------------- |
| Account | Workers Scripts  | Edit  | Publicar la agenda              |
| Account | Hyperdrive       | Edit  | Conectarla con la base de datos |
| Account | Account Settings | Read  | Saber cuál es tu cuenta         |
| Zone    | Workers Routes   | Edit  | Ponerla en tu dirección         |

Dale solo la cuenta y el dominio donde vivirá la agenda. Si ve más de una cuenta, di cuál en `CLOUDFLARE_ACCOUNT_ID`.

## 6. Publicar

En `deploy.json`:

```json
{
  "worker": "mi-agenda",
  "address": "agenda.midominio.com",
  "googleClientId": "000000000000-xxxxxxxx.apps.googleusercontent.com"
}
```

| Campo              | Qué es                                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `worker`           | El nombre del Worker en Cloudflare                                                                                                        |
| `address`          | La dirección de la agenda, que tiene que estar libre: si ya hay algo en ella, Alendly no lo reemplaza. También sirve una de `workers.dev` |
| `googleClientId`   | El identificador del cliente de Google                                                                                                    |
| `turnstileSiteKey` | Opcional. La llave pública de Turnstile, [contra robots](#contra-robots)                                                                  |
| `region`           | Opcional. Dónde está la base, como `aws:us-east-1`, si no es de Supabase                                                                  |
| `hyperdrive`       | Opcional. El identificador de un Hyperdrive hecho a mano, sin caché, si no quieres que Alendly haga uno                                   |

Te falta una llave, que inventas tú: `ALENDLY_SECRET`. Sirve cualquier texto al azar de 40 caracteres o más, de un gestor de contraseñas o de `npx alendly secret`. Guárdalo en el gestor **antes** de seguir. Con él se cifran los datos y se firman los enlaces: si se pierde, los nombres y correos guardados no se pueden recuperar.

### Desde GitHub

En el repositorio, en **Settings › Secrets and variables › Actions**, guarda las cinco llaves:

| Secreto                | De dónde sale                  |
| ---------------------- | ------------------------------ |
| `DATABASE_URL`         | Supabase, la de Session pooler |
| `CLOUDFLARE_API_TOKEN` | Cloudflare                     |
| `GOOGLE_CLIENT_SECRET` | Google Cloud                   |
| `RESEND_API_KEY`       | Resend                         |
| `ALENDLY_SECRET`       | La que inventaste              |

Después, en **Actions › Agenda**, oprime **Run workflow**. De ahí en adelante se publica sola cuando cambian los archivos de la agenda en `main`.

### Desde tu computador

Pon las mismas cinco en un archivo `.env` junto a `deploy.json`, que Git ignora, y corre:

```sh
npx alendly deploy
```

### Qué hace

`deploy` es el mismo comando la primera vez y todas las demás. Pone al día la base de datos, prepara la conexión, carga `alendly.json`, publica y revisa que respondan la página, Google y los correos. No muestra ninguna llave. Si algo falla, dice qué corregir, y lo corres otra vez. Lo que la gente está usando solo cambia al final.

Dos cosas lo detienen sin publicar nada: una dirección donde ya hay otro sitio, y un `ALENDLY_SECRET` que no es el de esa base.

`npx alendly status` repite la revisión cuando quieras.

### Abrirla

Entra a `https://agenda.midominio.com/panel` con tu cuenta de Google, que es la de `initial.host.googleAccounts` o, si no lo escribiste, la de `initial.host.email`, y conecta Google Calendar. Hasta ese momento la página no muestra horarios.

Antes de compartir la dirección, haz el recorrido desde un celular: reserva escribiendo los datos, revisa que el correo y el evento con Meet lleguen, mueve la cita y cancélala. Hazlo otra vez con «Continuar con Google», desde una cuenta que no sea la tuya. Con `googleOnly` basta esta segunda vez, y conviene repetirla con una cuenta de Google que tenga un correo de otro proveedor.

## Cambiarla y actualizarla

**Marca, textos y privacidad**: cambia `alendly.json`, míralo con `npx alendly dev`, y publica. Los horarios, las reglas y los límites se cambian en el panel. Si prefieres que vuelvan a los del archivo, `npx alendly apply --reset-rules`.

**Una versión nueva de Alendly**: lee sus [notas](https://github.com/deicide696/alendly/releases), instala la dirección de esa versión con `npm install` y publica. La base de datos se pone al día sola, siempre antes que el Worker.

**Un ambiente de prueba**: otra carpeta, con otro proyecto de Supabase, otro `worker`, otra `address` y otras llaves. Con el real son los dos proyectos del plan gratuito. O en la misma carpeta, otro archivo: `npx alendly deploy pruebas.json` usa el mismo `alendly.json` con las llaves que tenga el ambiente en ese momento.

## Contra robots

En Cloudflare › Turnstile, crea un widget para la dirección de la agenda. La llave pública va en `turnstileSiteKey` y la secreta se llama `TURNSTILE_SECRET_KEY`.

Sin ellas la agenda funciona, pero solo la protegen los límites de intentos. Con [`googleOnly`](configuracion.md#solo-con-google) no hacen falta: nadie reserva sin su cuenta de Google.

## Copias

En el plan gratuito de Supabase las copias las haces tú. El flujo **Copia de la agenda**, que dejó `init`, guarda una cada día durante 30 días con la misma `DATABASE_URL`. Para hacer una en el momento:

```sh
npx alendly backup copia.json.gz
```

Guarda todas las filas de un mismo momento, sin detener la agenda. Los datos de contacto salen cifrados: sin `ALENDLY_SECRET` no se leen, así que guarda la llave en otro lugar que las copias. Las fechas de las citas y el correo del profesional sí se leen, y por eso el repositorio tiene que ser privado.

El archivo del flujo tiene que estar en la rama principal del repositorio, la que GitHub llama _default branch_: en cualquier otra, [GitHub no corre el horario](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) y tampoco avisa. Corre la primera copia a mano desde **Actions**, y mira al día siguiente que haya salido otra sola. Si después falla, GitHub le escribe a quien cambió por última vez el horario.

### Volver a una copia

Crea otro proyecto de Supabase, pon su cadena en `DATABASE_URL` y, con la misma versión de Alendly y el mismo `ALENDLY_SECRET`:

```sh
npx alendly migrate
npx alendly restore copia.json.gz
npx alendly deploy
```

Una copia solo entra en una base vacía, para que no pueda borrar nada. Lo que se borró después de hacerla vuelve con ella: la limpieza de cada hora lo borra otra vez si ya cumplió su plazo, y lo que alguien pidió borrar antes hay que borrarlo de nuevo en el panel.

Restaura una copia de prueba antes de abrir la agenda: hasta entonces no sabes si sirve.

## Límites del plan gratuito

| Servicio                                                                     | Límite                                                   | Qué significa aquí                                                                                                                                   |
| ---------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Workers](https://developers.cloudflare.com/workers/platform/limits/)        | 100.000 peticiones al día y 10 ms de cómputo en cada una | De sobra en peticiones. El cómputo es lo que hay que vigilar: si las métricas del Worker muestran visitas cortadas por CPU, conviene el plan de pago |
| [Hyperdrive](https://developers.cloudflare.com/hyperdrive/platform/pricing/) | 100.000 consultas al día                                 | Una reserva completa usa unas 50, y la tarea de cada minuto, 1.440 al día                                                                            |
| [Supabase](https://supabase.com/pricing)                                     | 500 MB de base y 5 GB de salida al mes                   | De sobra: una cita ocupa unos pocos kilobytes                                                                                                        |
| [Resend](https://resend.com/pricing)                                         | 100 correos al día y 3.000 al mes                        | Cada cita usa entre 2 y 5                                                                                                                            |
