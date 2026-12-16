import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { api, ApiError, message, type Account } from './api'
import { Auth } from './forms'
import { Library } from './library'
import { Brand, Empty, Loading } from './common'
import '@fontsource-variable/onest'
import './style.css'

const token = location.pathname.match(/^\/share\/([^/]+)\/?$/)?.[1]
function App() {
  const [user, setUser] = useState<Account | null>()
  const [shared, setShared] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    async function init() {
      const me = await api.me()
      if (token) setShared((await api.accept(token)).workspace_id)
      setUser(me)
    }
    void init().catch((e) =>
      setError(
        token && e instanceof ApiError && e.status === 404 ? 'Доступ по ссылке закрыт' : message(e),
      ),
    )
  }, [])
  if (error)
    return (
      <main className="center">
        <Brand />
        <Empty title={error}>
          <button className="primary" onClick={() => location.reload()}>
            Повторить
          </button>
          <a href="/">Перейти в свою базу</a>
        </Empty>
      </main>
    )
  if (user === undefined)
    return (
      <main className="center">
        <Loading label="Открываем Полку…" />
      </main>
    )
  if (!user && !shared) return <Auth done={setUser} />
  return <Library id={shared || user!.workspace_id} user={user} login={setUser} />
}
createRoot(document.getElementById('root')!).render(<App />)
