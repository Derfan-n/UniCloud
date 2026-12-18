import { useEffect, useState } from 'react'
import { BookmarkPlus, Link2, Trash2 } from 'lucide-react'
import { api, message, type Client, type FriendLink } from './api'
import { Alert, Loading, Modal, useTask } from './common'
import { ShareControls } from './forms'

export function FriendLinks({ token, close, ownClient }: {
  token?: string
  close: () => void
  ownClient: Client
}) {
  const [links, setLinks] = useState<FriendLink[]>()
  const [url, setUrl] = useState(() => token ? location.origin + '/share/' + encodeURIComponent(token) : '')
  const [name, setName] = useState('')
  const [notice, setNotice] = useState('')
  const [panel, setPanel] = useState<'friends' | 'own'>('friends')
  const { busy, run, error, setError } = useTask()
  const shareTask = useTask()

  useEffect(() => {
    const controller = new AbortController()
    api.friendLinks(controller.signal).then(setLinks).catch((e) => {
      if (controller.signal.aborted) return
      setError(message(e))
      setLinks([])
    })
    return () => controller.abort()
  }, [setError])

  async function save() {
    setNotice('')
    let address: URL
    try {
      address = new URL(url.trim(), location.origin)
    } catch {
      setError('Вставьте ссылку на базу или папку UniCloud.')
      return
    }
    const match = address.pathname.match(/^\/share\/([A-Za-z0-9_-]+)\/?$/)
    if (address.origin !== location.origin || !match) {
      setError('Вставьте ссылку на базу или папку этого UniCloud.')
      return
    }
    const saved = await api.saveFriendLink(match[1], name)
    setLinks((previous) => [saved, ...(previous ?? []).filter((link) => link.id !== saved.id)])
    setUrl('')
    setName('')
    setNotice('Ссылка сохранена.')
  }

  return (
    <Modal title="Дружественные ссылки" close={close} busy={busy || shareTask.busy}>
      <div className="friendLinkTabs" role="group" aria-label="Разделы дружественных ссылок">
        <button type="button" className="outline" aria-pressed={panel === 'friends'}
          disabled={busy || shareTask.busy} onClick={() => setPanel('friends')}>
          <BookmarkPlus /> Ссылки друзей
        </button>
        <button type="button" className="outline" aria-pressed={panel === 'own'}
          disabled={busy || shareTask.busy} onClick={() => setPanel('own')}>
          <Link2 /> Моя ссылка
        </button>
      </div>
      <div hidden={panel !== 'friends'}>
        <div className="stack">
          {links ? links.length > 0 ? (
            <ul className="friendLinks">
              {links.map((link) => (
                <li key={link.id}>
                  <div>
                    {link.path ? <a href={link.path}>{link.name}</a> : <strong>{link.name}</strong>}
                    {!link.path && <small>Доступ закрыт</small>}
                  </div>
                  <button className="icon" aria-label={'Убрать ссылку «' + link.name + '»'} disabled={busy}
                    onClick={() => void run(async () => {
                      await api.removeFriendLink(link.id)
                      setLinks((previous) => previous?.filter((item) => item.id !== link.id))
                      setNotice('Ссылка убрана.')
                    })}>
                    <Trash2 />
                  </button>
                </li>
              ))}
            </ul>
          ) : !error && <p>Пока нет сохранённых ссылок.</p> : <Loading label="Загружаем ссылки…" />}
          <form onSubmit={(event) => { event.preventDefault(); void run(save) }}>
            <label>
              Ссылка друга
              <input data-focus={!token || undefined} value={url} onChange={(event) => setUrl(event.target.value)}
                placeholder="Вставьте ссылку на базу или папку" required maxLength={500} disabled={busy} />
            </label>
            <label>
              Название <span>· необязательно</span>
              <input data-focus={token ? true : undefined} value={name} onChange={(event) => setName(event.target.value)}
                placeholder="Например, конспекты Маши" maxLength={160} disabled={busy} />
            </label>
            <button type="submit" className="primary" disabled={busy || !links || !url.trim()}>
              <BookmarkPlus /> Сохранить ссылку
            </button>
          </form>
          <Alert>{error}</Alert>
          {notice && <p role="status">{notice}</p>}
        </div>
      </div>
      <div hidden={panel !== 'own'}>
        <ShareControls client={ownClient} task={shareTask} />
      </div>
    </Modal>
  )
}
