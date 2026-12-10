// Encrypted browser retry buffer. The API token and derived AES key are never
// written to IndexedDB. A new login cannot decrypt an old login's pending take.
const TTL = 24 * 3600_000
type Meta = { owner: string; id: string; at: string; expires: number }
type Chunk = { id: string; n: number; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }

function read<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((ok, no) => {
        request.onsuccess = () => ok(request.result)
        request.onerror = () => no(request.error)
    })
}

function done(tx: IDBTransaction): Promise<void> {
    return new Promise((ok, no) => {
        tx.oncomplete = () => ok()
        tx.onabort = tx.onerror = () => no(tx.error)
    })
}

function range(id: string) {
    return IDBKeyRange.bound([id, 0], [id, 240])
}

async function db() {
    const req = indexedDB.open('openlife.live.retry', 1)
    req.onupgradeneeded = () => {
        req.result.createObjectStore('sessions', {keyPath: 'owner'})
        req.result.createObjectStore('frames', {keyPath: ['id', 'n']})
    }
    return read(req)
}

async function ownerKey(token: string) {
    const bytes = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode('openlife/live/owner/' + token),
    )
    return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
}

async function key(token: string, id: string) {
    const encoder = new TextEncoder()
    const base = await crypto.subtle.importKey('raw', encoder.encode(token), 'HKDF', false, ['deriveKey'])
    return crypto.subtle.deriveKey(
        {name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(id), info: encoder.encode('openlife/live/pcm/v1')},
        base,
        {name: 'AES-GCM', length: 256},
        false,
        ['encrypt', 'decrypt'],
    )
}

const aad = (id: string, n: number) => new TextEncoder().encode(`${id}:${n}`)

async function discard(database: IDBDatabase, meta: Meta) {
    const tx = database.transaction(['sessions', 'frames'], 'readwrite'),
        end = done(tx)
    // Another tab may already have reserved a different take for this owner.
    const sessions = tx.objectStore('sessions')
    const current = await read<Meta | undefined>(sessions.get(meta.owner))
    if (current?.id === meta.id) sessions.delete(meta.owner)
    tx.objectStore('frames').delete(range(meta.id))
    await end
}

export class LiveSpool {
    private constructor(
        private database: IDBDatabase,
        private secret: CryptoKey,
        readonly meta: Meta,
    ) {
    }

    static async create(token: string, id: string, at: string) {
        const owner = await ownerKey(token),
            secret = await key(token, id),
            database = await db()
        const meta = {owner, id, at, expires: Date.now() + TTL}
        try {
            const tx = database.transaction('sessions', 'readwrite'),
                end = done(tx)
            tx.objectStore('sessions').add(meta) // no overwrite of a concurrent pending take
            await end
            return new LiveSpool(database, secret, meta)
        } catch (e) {
            database.close()
            throw e
        }
    }

    static async recover(token: string) {
        const owner = await ownerKey(token),
            database = await db()
        try {
            const metas: Meta[] = await read(database.transaction('sessions').objectStore('sessions').getAll())
            for (const m of metas) if (m.expires < Date.now()) await discard(database, m)
            const meta = metas.find((m) => m.owner === owner && m.expires >= Date.now())
            if (!meta) {
                database.close()
                return null
            }
            const secret = await key(token, meta.id)
            const chunks: Chunk[] = await read(
                database.transaction('frames').objectStore('frames').getAll(range(meta.id)),
            )
            const frames = await Promise.all(
                chunks.map((f, n) => {
                    if (f.n !== n) throw Error('capture_gap')
                    return crypto.subtle.decrypt(
                        {name: 'AES-GCM', iv: f.iv, additionalData: aad(meta.id, n)},
                        secret,
                        f.data,
                    )
                }),
            )
            return {spool: new LiveSpool(database, secret, meta), frames}
        } catch (e) {
            database.close()
            throw e
        }
    }

    async append(n: number, frame: ArrayBuffer) {
        if (n >= 240 || frame.byteLength > 32000 || this.meta.expires < Date.now()) throw Error('capture_limit')
        const iv = crypto.getRandomValues(new Uint8Array(12))
        const data = await crypto.subtle.encrypt(
            {name: 'AES-GCM', iv, additionalData: aad(this.meta.id, n)},
            this.secret,
            frame,
        )
        const tx = this.database.transaction(['sessions', 'frames'], 'readwrite'),
            end = done(tx)
        const current: Meta | undefined = await read(tx.objectStore('sessions').get(this.meta.owner))
        if (current?.id !== this.meta.id) {
            await end
            throw Error('capture_replaced')
        }
        tx.objectStore('frames').add({id: this.meta.id, n, iv, data})
        await end
    }

    close() {
        this.database.close()
    }

    async remove() {
        try {
            await discard(this.database, this.meta)
        } finally {
            this.close()
        }
    }
}
