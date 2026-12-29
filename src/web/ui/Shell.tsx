import { Fragment, type ComponentChildren } from 'preact'
import { project, whatsappLabel, whatsappUrl } from '../project.ts'

/** What every page of a client carries: whose agenda it is, where to ask and what it is not for. */
export function Shell({ children }: { children: ComponentChildren }) {
  const { brand, emergency, privacy, support } = project.settings
  const whatsapp = whatsappUrl()
  return (
    <div class="shell">
      <header class="brand">
        {brand.logo && <img src={`/brand/${brand.logo}`} alt="" height="44" />}
        <p>
          {brand.name}
          {brand.url && <a href={brand.url}>Volver a {new URL(brand.url).host}</a>}
        </p>
      </header>
      <main>{children}</main>
      <footer>
        {emergency && (
          <p>
            {emergency.text}
            {emergency.phones.map((phone) => (
              <Fragment key={phone}>
                {' '}
                <a class="call" href={`tel:${phone}`}>
                  Llamar al {phone}
                </a>
              </Fragment>
            ))}
          </p>
        )}
        <p class="links">
          {whatsapp && (
            <a href={whatsapp} target="_blank" rel="noreferrer">
              ¿Dudas? {whatsappLabel}
            </a>
          )}
          {!whatsapp && support.email && <a href={`mailto:${support.email}`}>¿Dudas? Escríbenos</a>}
          <a href={privacy.policyUrl} target="_blank" rel="noreferrer">
            Política de privacidad
          </a>
        </p>
      </footer>
    </div>
  )
}
