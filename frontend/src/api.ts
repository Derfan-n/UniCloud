export type Account = { user_id: string; workspace_id: string; email?: string }
export type FriendLink = { id: string; name: string; path: string | null }
export type Named = { id: string; name: string }
export type Workspace = Named & { can_edit: boolean; folder_id?: string | null }
export type Folder = Named & { subject_id: string; material_count: number }
export type FolderHit = Folder & { subject: string }
export type Proposal = {
  id: string
  folder_id: string | null
  name: string
  reason: string
  material_ids: string[]
  snoozed: boolean
}
export type OrganizationAction = {
  action: 'accept' | 'dismiss' | 'snooze'
  name?: string
  material_ids?: string[]
}
export type MoveRequest = {
  subject_id: string
  material_ids: string[]
  folder_id?: string | null
  name?: string
  request_id: string
  expected_folders: Record<string, string | null>
}
export const formats = { pdf: 'PDF', docx: 'DOCX', jpg: 'JPG', png: 'PNG', note: 'Заметка' }
export type Format = keyof typeof formats
export type Material = {
  id: string
  title: string
  subject_id: string
  tag_id: string | null
  folder_id?: string | null
  is_imported: boolean
  file_type: Format
  author: string | null
  note_text: string | null
  open_url: string
  status: 'pending' | 'ready' | 'failed'
}
export type MaterialChanges = Partial<
  Pick<Material, 'title' | 'author' | 'subject_id' | 'tag_id' | 'folder_id'>
> & {
  expected_folder_id?: string | null
  expected_subject_id?: string
}
export type Hit = Pick<Material, 'title' | 'file_type' | 'open_url'> & {
  material_id: string
  subject: string
  subject_id?: string
  folder_id?: string | null
  folder_name?: string | null
  snippet: string | null
  page: number | null
  pages?: number[]
}
export type ImportResult = {
  source_material_id: string
  material_id: string
  status: 'imported' | 'already_exists'
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}
export function message(e: unknown) {
  return e instanceof ApiError
    ? e.message
    : 'Не удалось связаться с сервером. Проверьте соединение и повторите попытку.'
}
async function request<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const multipart = body instanceof FormData
  const response = await fetch('/api' + path, {
    method,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body && !multipart ? { 'Content-Type': 'application/json' } : undefined,
    body: multipart ? body : JSON.stringify(body),
  })
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => null)
  if (!response.ok || !data)
    throw new ApiError(
      response.status,
      data?.error?.message ||
        (response.status === 413 ? 'Файл слишком большой' : 'Сервис недоступен. Попробуйте ещё раз.'),
    )
  return data
}
export const api = {
  async me() {
    try {
      return await request<Account>('/me')
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return null
      throw e
    }
  },
  auth: (signup: boolean, email: string, password: string) =>
    request<Account>(signup ? '/auth/register' : '/auth/login', 'POST', { email, password }),
  logout: () => request<void>('/auth/logout', 'POST'),
  accept: (token: string) =>
    request<{ workspace_id: string; folder_id?: string | null }>(
      '/share/' + encodeURIComponent(token) + '/accept',
      'POST',
    ),
  friendLinks: (signal?: AbortSignal) =>
    request<FriendLink[]>('/friend-links', 'GET', undefined, signal),
  saveFriendLink: (token: string, name: string) =>
    request<FriendLink>('/friend-links', 'POST', { token, name }),
  removeFriendLink: (id: string) =>
    request<void>('/friend-links/' + encodeURIComponent(id), 'DELETE'),
}
export function workspace(id: string, scope?: string) {
  const base = '/workspaces/' + encodeURIComponent(id)
  function scoped(path: string) {
    if (!scope) return path
    const url = new URL(path, location.origin)
    url.searchParams.set('scope_folder_id', scope)
    return url.pathname + url.search + url.hash
  }
  return {
    scoped,
    info: (signal?: AbortSignal) => request<Workspace>(scoped(base), 'GET', undefined, signal),
    subjects: (signal?: AbortSignal) =>
      request<Named[]>(scoped(base + '/subjects'), 'GET', undefined, signal),
    tags: (signal?: AbortSignal) => request<Named[]>(scoped(base + '/tags'), 'GET', undefined, signal),
    createTag: (name: string) => request<Named>(base + '/tags', 'POST', { name }),
    createSubject: (name: string) => request<Named>(base + '/subjects', 'POST', { name }),
    folders: (signal?: AbortSignal) =>
      request<Folder[]>(scoped(base + '/folders'), 'GET', undefined, signal),
    createFolder: (subject_id: string, name: string) =>
      request<Folder>(base + '/folders', 'POST', { subject_id, name }),
    renameFolder: (folder: string, name: string) =>
      request<Folder>(base + '/folders/' + encodeURIComponent(folder), 'PATCH', { name }),
    removeFolder: (folder: string) =>
      request<void>(base + '/folders/' + encodeURIComponent(folder), 'DELETE'),
    move: (body: MoveRequest) =>
      request<{ folder: Folder | null; material_ids: string[] }>(base + '/folders/move', 'POST', body),
    proposals: (subject: string, signal?: AbortSignal) =>
      request<Proposal[]>(
        base + '/subjects/' + encodeURIComponent(subject) + '/organization',
        'GET',
        undefined,
        signal,
      ),
    organize: (subject: string, proposal: string, body: OrganizationAction) =>
      request<unknown>(
        base +
          '/subjects/' +
          encodeURIComponent(subject) +
          '/organization/' +
          encodeURIComponent(proposal),
        'POST',
        body,
      ),
    materials: (signal?: AbortSignal) =>
      request<Material[]>(scoped(base + '/materials'), 'GET', undefined, signal),
    material: (mid: string, signal?: AbortSignal) =>
      request<Material>(
        scoped(base + '/materials/' + encodeURIComponent(mid)),
        'GET',
        undefined,
        signal,
      ),
    add: (data: FormData) => request<Material>(base + '/materials', 'POST', data),
    update: (mid: string, changes: MaterialChanges) =>
      request<Material>(base + '/materials/' + encodeURIComponent(mid), 'PATCH', changes),
    remove: (mid: string) => request<void>(base + '/materials/' + encodeURIComponent(mid), 'DELETE'),
    removeMaterials: (material_ids: string[]) =>
      request<void>(base + '/materials', 'DELETE', { material_ids }),
    search: (query: string, signal: AbortSignal) =>
      request<{ items: Hit[]; folders?: FolderHit[] }>(
        scoped(base + '/search?q=' + encodeURIComponent(query)),
        'GET',
        undefined,
        signal,
      ),
    share: (folder?: string) =>
      request<{ url: string }>(
        base + (folder ? '/folders/' + encodeURIComponent(folder) : '') + '/share-link',
        'POST',
      ),
    revoke: (folder?: string) =>
      request<void>(
        base + (folder ? '/folders/' + encodeURIComponent(folder) : '') + '/share-link',
        'DELETE',
      ),
    saveFolder: (source_workspace_id: string, source_folder_id: string, scope_folder_id?: string) =>
      request<{ items: ImportResult[] }>(base + '/imports', 'POST', {
        source_workspace_id,
        source_folder_id,
        scope_folder_id,
      }),
    save: (source_workspace_id: string, ids: string[], scope_folder_id?: string) =>
      request<{ items: ImportResult[] }>(base + '/imports', 'POST', {
        source_workspace_id,
        scope_folder_id,
        items: ids.map((material_id) => ({ material_id })),
      }),
  }
}
export type Client = ReturnType<typeof workspace>

export type AssistantMode = 'plan' | 'explain' | 'analogies' | 'report' | 'practice' | 'defense' | 'visualize'
export type ChartData = {
  title: string; x_label: string; y_label: string; kind: 'line' | 'bar' | 'scatter'
  series: { name: string; points: [number, number][] }[]
}
export type AssistantAnswer = {
  reply: string
  sources: { id: string; material_id: string; title: string; page: number | null; kind: Format }[]
  chart: ChartData | null
  assessment: { topic: string; score: number; feedback: string } | null
  context_count: number
  revision: number
}
export type StudySource = { kind: 'material' | 'folder'; id: string; label: string; subject: string; format?: string; empty?: boolean }
export type StudyTarget = StudySource | { kind: 'materials'; files: StudySource[] }
export type StudySelection = Pick<StudySource, 'kind' | 'id'> | { kind: 'materials'; ids: string[] }
export type StudyConversation = { source: StudySelection; title: string; updated_at: string | null }
export type StudyTurn = { role: 'user' | 'assistant'; content: string; result?: AssistantAnswer }
export function assistantApi(id: string) {
  const base = '/workspaces/' + encodeURIComponent(id)
  const sourcePath = (source: StudyTarget) => {
    const params = new URLSearchParams()
    if (source.kind === 'materials') {
      for (const file of source.files) params.append('material_ids', file.id)
    } else params.set(source.kind + '_id', source.id)
    return base + '/assistant?' + params
  }
  const chatgpt = base + '/assistant/chatgpt'
  return {
    chatgptStatus: () => request<{ connected: boolean; email: string }>(chatgpt),
    chatgptStart: () => request<{ url: string }>(chatgpt + '/start', 'POST'),
    chatgptModels: () => request<{ id: string; name: string }[]>(chatgpt + '/models'),
    chatgptDisconnect: () => request<{ revoked: boolean }>(chatgpt, 'DELETE'),
    history: (signal?: AbortSignal) =>
      request<StudyConversation[]>(base + '/assistant/history', 'GET', undefined, signal),
    info: (source: StudyTarget) => request<{ folder: string | null; materials: number; notes: number; ready: number; pending: number; revision: number; turns: StudyTurn[] }>(sourcePath(source)),
    clear: (source: StudyTarget) => request<{ revision: number }>(sourcePath(source), 'DELETE'),
    send: (source: StudyTarget, body: { provider: 'chatgpt'; model: string; mode: AssistantMode; message: string; revision: number }) =>
      request<AssistantAnswer>(sourcePath(source), 'POST', body),
  }
}
