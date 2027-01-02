# Instalación

Publica Alendly con tus propias cuentas. Necesitas:

- una cuenta de Cloudflare con el dominio donde vivirá la agenda;
- una cuenta de [Supabase](https://supabase.com) para la base de datos;
- una cuenta de Google, de Gmail o de Google Workspace, que es la dueña del calendario y abre el panel;
- una cuenta de [Resend](https://resend.com) para los correos.

Los cuatro tienen plan gratuito, y un consultorio cabe en ellos: ver [Límites](#límites-del-plan-gratuito).

## 1. La base de datos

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

1. En Supabase, crea un proyecto en la región específica **East US (North Virginia)**, `us-east-1`. Una región general puede dejarlo en otro lugar, y después no se cambia. Si escoges otra, pon la misma en `placement` en el paso siguiente.
2. En **Integrations › Data API**, apaga **Enable Data API**. Alendly no la usa, y sus tablas tampoco se ven por ahí.
3. En **Connect**, copia la cadena **Session pooler**, que funciona desde cualquier red, y ponla en un archivo `.env`, que Git ignora:

```sh
DATABASE_URL="postgresql://postgres.REFERENCIA:CLAVE@SERVIDOR.pooler.supabase.com:5432/postgres"
```

4. Crea las tablas:

```sh
pnpm install
pnpm db:migrate
```

5. Alendly no usa la clave de dueño, sino un rol que solo lee y escribe filas. En **SQL Editor**, dale una clave larga, de letras y números:

```sql
ALTER ROLE alendly_worker LOGIN PASSWORD 'OTRA-CLAVE';
```

### Conectarla con Cloudflare

Cloudflare llega a la base por Hyperdrive, que mantiene las conexiones abiertas. Aquí va la cadena **Direct connection**, con el rol y la clave del paso anterior:

```sh
npx wrangler login
npx wrangler hyperdrive create alendly --caching-disabled \
  --connection-string="postgresql://alendly_worker:OTRA-CLAVE@db.REFERENCIA.supabase.co:5432/postgres"
```

`--caching-disabled` es obligatorio. Sin esa opción, Hyperdrive repite durante un minuto lo que ya leyó, y la página ofrecería horas que alguien acaba de tomar.

Copia `wrangler.jsonc` a `wrangler.local.jsonc`, que Git ignora, y cambia en la copia:

```jsonc
{
  "hyperdrive": [{ "binding": "HYPERDRIVE", "id": "EL QUE TE DIO EL COMANDO" }],
  "placement": { "region": "aws:us-east-1" },
  "routes": [{ "pattern": "agenda.midominio.com", "custom_domain": true }],
  "vars": {
    "ENVIRONMENT": "production",
    "DEFAULT_PROJECT": "mi-consultorio",
    "PUBLIC_ORIGIN": "https://agenda.midominio.com",
    "GOOGLE_CLIENT_ID": "…",
    "TURNSTILE_SITE_KEY": "…",
  },
}
```

`placement` acerca el Worker a la base: es la región del proyecto de Supabase, con `aws:` delante. `DEFAULT_PROJECT` es el `slug` de tu `alendly.json`, y `PUBLIC_ORIGIN`, la dirección que llevan los enlaces de los correos. El dominio tiene que estar activo en Cloudflare y esa dirección no puede tener ya un registro CNAME.

## 2. La llave

```sh
pnpm run --silent secrets
```

Guarda lo que imprime en un gestor de contraseñas **antes** de seguir. Con esa llave se cifran los datos y se firman los enlaces: si se pierde, los nombres y correos guardados no se pueden recuperar. No la pongas en ningún archivo.

```sh
npx wrangler secret put ALENDLY_SECRET -c wrangler.local.jsonc
```

## 3. Google

Un mismo cliente de Google sirve para tres cosas: que tú entres al panel, conectar tu calendario y que quien reserva pueda entrar sin escribir sus datos. Sin él, el panel no abre.

En [Google Cloud](https://console.cloud.google.com/):

1. Crea un proyecto y activa **Google Calendar API**.
2. Configura la pantalla de consentimiento:
   - En el nombre de la aplicación pon el nombre discreto de tu marca, sin la profesión. Lo ve quien entra con Google, y queda en la lista de aplicaciones de su cuenta.
   - Agrega estos permisos: `openid`, `userinfo.email`, `userinfo.profile`, `calendar.events.freebusy`, `calendar.events.owned` y `calendar.calendarlist.readonly`. Los tres del calendario solo se le piden al profesional.
   - Escoge **External** y publícala: tiene que decir **In production**.
3. Crea un cliente OAuth de tipo **Aplicación web** con estas dos direcciones de retorno:
   - `https://agenda.midominio.com/entrar`
   - `https://agenda.midominio.com/api/google/callback`
4. Pon el identificador del cliente en `GOOGLE_CLIENT_ID` y guarda el secreto:

```sh
npx wrangler secret put GOOGLE_CLIENT_SECRET -c wrangler.local.jsonc
```

Los otros dos [estados del proyecto](https://support.google.com/cloud/answer/15549945) no sirven aquí. En **Testing**, Google corta la conexión con el calendario a los siete días y la agenda deja de mostrar horarios. En el modo **Personal** solo entra la cuenta que creó el proyecto, así que nadie más podría usar Google para reservar, y no se puede deshacer.

Sin verificar el proyecto, Google le muestra una advertencia a quien conecta su calendario, una sola vez, y deja conectar [hasta 100 cuentas](https://support.google.com/cloud/answer/7454865). Entrar para reservar no pide el calendario: no lleva esa advertencia ni cuenta en ese límite. Mientras no verifiques la marca, Google puede mostrar tu dominio en lugar del nombre.

## 4. Correos

En Resend, verifica el dominio de `mail.from` y crea una llave que solo pueda enviar:

```sh
npx wrangler secret put RESEND_API_KEY -c wrangler.local.jsonc
```

## 5. Contra robots

En Cloudflare › Turnstile, crea un widget para la dirección de la agenda. La llave pública va en `TURNSTILE_SITE_KEY` y la secreta:

```sh
npx wrangler secret put TURNSTILE_SECRET_KEY -c wrangler.local.jsonc
```

Sin estas dos llaves la agenda funciona, pero solo la protegen los límites de intentos. Con [`googleOnly`](configuracion.md#solo-con-google) no hacen falta: nadie reserva sin su cuenta de Google.

## 6. Publicar

```sh
pnpm db:migrate
pnpm config:apply mi-consultorio/alendly.json
pnpm run deploy -c wrangler.local.jsonc
```

El primer `secret put` crea el Worker si todavía no existe. Después entra a `https://agenda.midominio.com/panel` con tu cuenta de Google, que es la de `initial.host.googleAccounts` o, si no lo escribiste, la de `initial.host.email`, y conecta Google Calendar. Hasta ese momento la página no muestra horarios.

Antes de compartir la dirección, haz el recorrido desde un celular: reserva escribiendo los datos, revisa que el correo y el evento con Meet lleguen, mueve la cita y cancélala. Hazlo otra vez con «Continuar con Google», desde una cuenta que no sea la tuya. Con `googleOnly` basta esta segunda vez, y conviene repetirla con una cuenta de Google que tenga un correo de otro proveedor.

## Actualizar

Lee las notas de la versión, [haz una copia](#copias) y repite el paso 6. Las migraciones van siempre antes que el Worker.

## Desde un repositorio privado

Si tu configuración vive aparte, guarda allí `alendly.json`, el logo y tu `wrangler.local.jsonc`, y publica desde una versión etiquetada de Alendly: clona esa etiqueta, copia los archivos dentro y corre el paso 6. Para probar cambios sin tocar la agenda real, `pnpm dev` levanta todo en tu computador, con una base propia. Si quieres un ambiente publicado de prueba, usa otro archivo de Wrangler con otro `name`, otro proyecto de Supabase, otra dirección (en `routes` y en `PUBLIC_ORIGIN`) y otra llave: con el real son los dos proyectos del plan gratuito.

## Copias

```sh
pnpm db:backup copia.json.gz
```

Guarda todas las filas de un mismo momento, sin detener la agenda. Los datos de contacto salen cifrados: sin `ALENDLY_SECRET` no se leen, así que guarda la llave en otro lugar que las copias. Las fechas de las citas y el correo del profesional sí se leen.

Para volver a una copia, crea otro proyecto de Supabase, corre `pnpm db:migrate` con la misma versión de Alendly y luego:

```sh
pnpm db:restore copia.json.gz
```

Después dales sus claves a los roles, crea otro Hyperdrive y publica con él. Una copia solo entra en una base vacía, para que no pueda borrar nada. Lo que se borró después de hacer la copia vuelve con ella: la limpieza de cada hora lo borra otra vez si ya cumplió su plazo, y lo que alguien pidió borrar antes hay que borrarlo de nuevo en el panel.

### Una copia diaria

En el plan gratuito, haz que la copia sea diaria. No le des la clave del dueño de la base, que puede borrarla entera, sino un rol que solo lee. En **SQL Editor**, ponle una clave larga, de letras y números:

```sql
ALTER ROLE alendly_backup LOGIN PASSWORD 'UNA-TERCERA-CLAVE';
```

Con tu configuración en un repositorio privado de GitHub, guarda como secreto `DATABASE_URL` la cadena **Session pooler** con ese rol:

```sh
postgresql://alendly_backup.REFERENCIA:UNA-TERCERA-CLAVE@SERVIDOR.pooler.supabase.com:5432/postgres
```

Y agrega `.github/workflows/copia.yml`, que conserva cada copia 30 días:

```yaml
name: Copia diaria
on:
  schedule: [{ cron: '23 8 * * *' }]
  workflow_dispatch:
permissions:
  contents: read
jobs:
  copia:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
        with: { repository: deicide696/alendly, ref: LA-VERSIÓN-QUE-USAS }
      - uses: pnpm/action-setup@v6
      - uses: actions/setup-node@v7
        with: { node-version: 22 }
      - run: pnpm install --frozen-lockfile
      - run: pnpm db:backup copia.json.gz
        env:
          DATABASE_URL: ${{ secrets.DATABASE_URL }}
      - uses: actions/upload-artifact@v7
        with: { name: copia, path: copia.json.gz, retention-days: 30, if-no-files-found: error }
```

El archivo tiene que estar en la rama principal del repositorio, la que GitHub llama _default branch_: en cualquier otra, [GitHub no corre el horario](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) y tampoco avisa. Corre la primera copia a mano desde la pestaña **Actions**, y mira al día siguiente que haya salido otra sola. Si después falla, GitHub le escribe a quien cambió por última vez el horario.

Restaura una copia de prueba antes de abrir la agenda: hasta entonces no sabes si sirve.

## Límites del plan gratuito

| Servicio                                                                     | Límite                                                   | Qué significa aquí                                                                                                                                   |
| ---------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Workers](https://developers.cloudflare.com/workers/platform/limits/)        | 100.000 peticiones al día y 10 ms de cómputo en cada una | De sobra en peticiones. El cómputo es lo que hay que vigilar: si las métricas del Worker muestran visitas cortadas por CPU, conviene el plan de pago |
| [Hyperdrive](https://developers.cloudflare.com/hyperdrive/platform/pricing/) | 100.000 consultas al día                                 | Una reserva completa usa unas 50, y la tarea de cada minuto, 1.440 al día                                                                            |
| [Supabase](https://supabase.com/pricing)                                     | 500 MB de base y 5 GB de salida al mes                   | De sobra: una cita ocupa unos pocos kilobytes                                                                                                        |
| [Resend](https://resend.com/pricing)                                         | 100 correos al día y 3.000 al mes                        | Cada cita usa entre 2 y 5                                                                                                                            |
