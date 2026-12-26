# Instalación

Publica Alendly en tu propia cuenta de Cloudflare. Necesitas:

- una cuenta de Cloudflare con el dominio donde vivirá la agenda;
- una cuenta de Google, que es la dueña del calendario;
- una cuenta de [Resend](https://resend.com) para los correos.

Los tres tienen plan gratuito, y un consultorio cabe en ellos: ver [Límites](#límites-del-plan-gratuito).

## 1. La base de datos

```sh
pnpm install
npx wrangler login
npx wrangler d1 create alendly --location enam
```

`enam` es el este de Norteamérica, lo más cercano a Suramérica que [ofrece D1](https://developers.cloudflare.com/d1/configuration/data-location/). Se escoge al crearla.

Copia `wrangler.jsonc` a `wrangler.local.jsonc`, que Git ignora, y cambia en la copia:

```jsonc
{
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "alendly",
      "database_id": "EL QUE TE DIO EL COMANDO",
      "migrations_dir": "migrations",
    },
  ],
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

`DEFAULT_PROJECT` es el `slug` de tu `alendly.json`, y `PUBLIC_ORIGIN`, la dirección que llevan los enlaces de los correos. El dominio tiene que estar activo en Cloudflare y esa dirección no puede tener ya un registro CNAME.

## 2. La llave

```sh
pnpm run --silent secrets
```

Guarda lo que imprime en un gestor de contraseñas **antes** de seguir. Con esa llave se cifran los datos y se firman los enlaces: si se pierde, los nombres y correos guardados no se pueden recuperar. No la pongas en ningún archivo.

```sh
npx wrangler secret put ALENDLY_SECRET -c wrangler.local.jsonc
```

## 3. Google Calendar

En [Google Cloud](https://console.cloud.google.com/), con la misma cuenta del calendario:

1. Crea un proyecto y activa **Google Calendar API**.
2. Configura la pantalla de consentimiento con estos permisos: `calendar.events.freebusy`, `calendar.events.owned` y `calendar.calendarlist.readonly`.
3. Crea un cliente OAuth de tipo **Aplicación web** con esta dirección de retorno: `https://agenda.midominio.com/api/google/callback`.
4. Pon el identificador del cliente en `GOOGLE_CLIENT_ID` y guarda el secreto:

```sh
npx wrangler secret put GOOGLE_CLIENT_SECRET -c wrangler.local.jsonc
```

No dejes el proyecto en estado **Testing**: Google corta esas conexiones [a los siete días](https://support.google.com/cloud/answer/15549945) y la agenda dejaría de mostrar horarios. Si el calendario es de la misma cuenta que creó el proyecto, el modo personal que describe esa página evita ese corte y la verificación. Si es de otra cuenta, publícalo **In production**: sin verificar, Google muestra una advertencia antes de aceptar y permite hasta 100 personas.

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

Sin estas dos llaves la agenda funciona, pero solo la protegen los límites de intentos.

## 6. Publicar

```sh
npx wrangler d1 migrations apply DB --remote -c wrangler.local.jsonc
pnpm config:apply mi-consultorio/alendly.json --remote -c wrangler.local.jsonc
pnpm run deploy -c wrangler.local.jsonc
```

El primer `secret put` crea el Worker si todavía no existe. Después entra a `https://agenda.midominio.com/panel` con el correo de `initial.host.email` y conecta Google Calendar. Hasta ese momento la página no muestra horarios.

Antes de compartir la dirección, haz el recorrido desde un celular: reserva, revisa que el correo y el evento con Meet lleguen, mueve la cita y cancélala.

## Actualizar

Lee las notas de la versión y repite el paso 6. Las migraciones van siempre antes que el Worker.

## Desde un repositorio privado

Si tu configuración vive aparte, guarda allí `alendly.json`, el logo y tu `wrangler.local.jsonc`, y publica desde una versión etiquetada de Alendly: clona esa etiqueta, copia los archivos dentro y corre el paso 6. Para probar cambios sin tocar la agenda real, usa otro archivo de Wrangler con otro `name`, otra base de datos, otra dirección (en `routes` y en `PUBLIC_ORIGIN`) y otra llave.

## Copias y llave

- D1 deja volver la base a cualquier minuto de [los últimos 7 días](https://developers.cloudflare.com/d1/reference/time-travel/) en el plan gratuito, y 30 en el de pago.
- `npx wrangler d1 export DB --remote --output copia.sql -c wrangler.local.jsonc` la descarga. Los datos de contacto salen cifrados: sin la llave no se leen.

## Límites del plan gratuito

| Servicio                                                              | Límite                                                   | Qué significa aquí                                                                                                                                   |
| --------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Workers](https://developers.cloudflare.com/workers/platform/limits/) | 100.000 peticiones al día y 10 ms de cómputo en cada una | De sobra en peticiones. El cómputo es lo que hay que vigilar: si las métricas del Worker muestran visitas cortadas por CPU, conviene el plan de pago |
| [D1](https://developers.cloudflare.com/d1/platform/pricing/)          | 5 millones de filas leídas y 100.000 escritas al día     | De sobra                                                                                                                                             |
| [Resend](https://resend.com/pricing)                                  | 100 correos al día y 3.000 al mes                        | Cada cita usa entre 2 y 5                                                                                                                            |
