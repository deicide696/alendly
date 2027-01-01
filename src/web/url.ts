import { useEffect, useState } from 'preact/hooks'

type Changes = Record<string, string | null>

/**
 * The step of a page lives in its address, so "Back" goes one step back. The part after "#" stays
 * as it came: it holds the token of the link.
 */
export function useSearch() {
  const [search, setSearch] = useState(() => new URLSearchParams(location.search))
  useEffect(() => {
    const read = () => setSearch(new URLSearchParams(location.search))
    addEventListener('popstate', read)
    return () => removeEventListener('popstate', read)
  }, [])

  const go = (changes: Changes, options: { replace?: boolean; stay?: boolean } = {}) => {
    const next = new URLSearchParams(location.search)
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    const query = next.toString()
    const url = `${location.pathname}${query ? `?${query}` : ''}${location.hash}`
    if (options.replace) history.replaceState(null, '', url)
    else history.pushState(null, '', url)
    // The button that brought the person here was below: the next step begins at its title.
    if (!options.stay) scrollTo(0, 0)
    setSearch(next)
  }
  return [search, go] as const
}
