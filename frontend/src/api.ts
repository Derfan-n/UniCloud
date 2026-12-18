export type Account = { user_id: string; workspace_id: string }
export type Named = { id: string; name: string }
export type Workspace = Named & { can_edit: boolean }
export const formats = { pdf: 'PDF', docx: 'DOCX', jpg: 'JPG', png: 'PNG', note: 'Заметка' }
export type Format = keyof typeof formats
export type Material = {
  id: string
  title: string
  subject_id: string
  tag_id: string | null
  is_imported: boolean
  file_type: Format
  author: string | null
  note_text: string | null
  open_url: string
  status: 'pending' | 'ready' | 'failed'
}
export type MaterialChanges = Partial<Pick<Material, 'title' | 'author' | 'subject_id' | 'tag_id'>>
export type Hit = Pick<Material, 'title' | 'file_type' | 'open_url'> & {
  material_id: string
  subject: string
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
    request<{ workspace_id: string }>('/share/' + encodeURIComponent(token) + '/accept', 'POST'),
}
export function workspace(id: string) {
  const base = '/workspaces/' + encodeURIComponent(id)
  return {
    info: (signal?: AbortSignal) => request<Workspace>(base, 'GET', undefined, signal),
    subjects: (signal?: AbortSignal) => request<Named[]>(base + '/subjects', 'GET', undefined, signal),
    tags: (signal?: AbortSignal) => request<Named[]>(base + '/tags', 'GET', undefined, signal),
    createTag: (name: string) => request<Named>(base + '/tags', 'POST', { name }),
    createSubject: (name: string) => request<Named>(base + '/subjects', 'POST', { name }),
    materials: (signal?: AbortSignal) =>
      request<Material[]>(base + '/materials', 'GET', undefined, signal),
    material: (mid: string, signal?: AbortSignal) =>
      request<Material>(base + '/materials/' + encodeURIComponent(mid), 'GET', undefined, signal),
    add: (data: FormData) => request<Material>(base + '/materials', 'POST', data),
    update: (mid: string, changes: MaterialChanges) =>
      request<Material>(base + '/materials/' + encodeURIComponent(mid), 'PATCH', changes),
    remove: (mid: string) => request<void>(base + '/materials/' + encodeURIComponent(mid), 'DELETE'),
    search: (query: string, signal: AbortSignal) =>
      request<{ items: Hit[] }>(
        base + '/search?q=' + encodeURIComponent(query),
        'GET',
        undefined,
        signal,
      ),
    share: () => request<{ url: string }>(base + '/share-link', 'POST'),
    revoke: () => request<void>(base + '/share-link', 'DELETE'),
    save: (source_workspace_id: string, ids: string[]) =>
      request<{ items: ImportResult[] }>(base + '/imports', 'POST', {
        source_workspace_id,
        items: ids.map((material_id) => ({ material_id })),
      }),
  }
}
export type Client = ReturnType<typeof workspace>
