import '@testing-library/jest-dom'

if (typeof globalThis.localStorage?.getItem !== 'function') {
  const stores = new WeakMap<object, Map<string, string>>()
  const getStore = (target: object): Map<string, string> => {
    let store = stores.get(target)
    if (!store) {
      store = new Map<string, string>()
      stores.set(target, store)
    }
    return store
  }

  const proto = typeof Storage !== 'undefined' ? Storage.prototype : {}
  Object.defineProperties(proto, {
    clear: {
      value() {
        getStore(this).clear()
      },
      writable: true,
      configurable: true,
    },
    getItem: {
      value(key: string) {
        return getStore(this).get(String(key)) ?? null
      },
      writable: true,
      configurable: true,
    },
    key: {
      value(index: number) {
        return Array.from(getStore(this).keys())[index] ?? null
      },
      writable: true,
      configurable: true,
    },
    removeItem: {
      value(key: string) {
        getStore(this).delete(String(key))
      },
      writable: true,
      configurable: true,
    },
    setItem: {
      value(key: string, value: string) {
        getStore(this).set(String(key), String(value))
      },
      writable: true,
      configurable: true,
    },
  })

  for (const name of ['localStorage', 'sessionStorage'] as const) {
    const storage = Object.create(proto, {
      length: {
        get() {
          return getStore(this).size
        },
        configurable: true,
      },
    }) as Storage
    Object.defineProperty(globalThis, name, {
      value: storage,
      writable: true,
      configurable: true,
    })
    if (typeof window !== 'undefined') {
      Object.defineProperty(window, name, {
        value: storage,
        writable: true,
        configurable: true,
      })
    }
  }
}
