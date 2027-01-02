import type { ComponentChildren } from 'preact'
import { project, whatsappUrl } from '../project.ts'

/** What every page of a client carries: whose agenda it is, where to ask and what it is not for. */
export function Shell({ children }: { children: ComponentChildren }) {
  const { brand, emergency, privacy, support } = project.settings
  const whatsapp = whatsappUrl()
  return (
    <div class="shell">
      <header class="brand">
        {brand.logo && <img src={`/brand/${brand.logo}`} alt="" height="44" />}
        <p>{brand.name}</p>
      </header>
      <main>{children}</main>
      <footer>
        {emergency && (
          <p>
            {emergency.text}
            {emergency.phone && (
              <>
                {' '}
                <a href={`tel:${emergency.phone}`}>Llamar al {emergency.phone}</a>
              </>
            )}
          </p>
        )}
        <p class="links">
          {whatsapp && (
            <a href={whatsapp} target="_blank" rel="noreferrer">
              ¿Dudas? Escríbenos por WhatsApp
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
