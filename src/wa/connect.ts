import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } from '@whiskeysockets/baileys'
import { Boom } from '@hapi/boom'
import { supabase } from '../db/supabase.js'
import { handleIncoming } from '../ai/handler.js'

const sockets = new Map<string, any>()

export async function connectStore(storeId: string) {
  const { state, saveCreds } = await useMultiFileAuthState(`./sessions/${storeId}`)
  const { version } = await fetchLatestBaileysVersion()
  const sock = makeWASocket({ version, auth: state, printQRInTerminal: false })
  sockets.set(storeId, sock)
  sock.ev.on('creds.update', saveCreds)
  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update
    if (qr) {
      await supabase.from('wa_sessions').upsert({ store_id: storeId, qr_code: qr, status: 'waiting_qr' })
    }
    if (connection === 'open') {
      await supabase.from('wa_sessions').upsert({ store_id: storeId, qr_code: null, status: 'connected' })
    }
    if (connection === 'close') {
      const code = (lastDisconnect?.error as Boom)?.output?.statusCode
      if (code !== DisconnectReason.loggedOut) connectStore(storeId)
    }
  })
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const m of messages) {
      if (m.key.fromMe) {
        const phone = m.key.remoteJid?.replace('@s.whatsapp.net', '')
        const { data: conv } = await supabase.from('conversations').select('*').eq('store_id', storeId).eq('customer_phone', phone).single()
        if (conv) await supabase.from('conversations').update({ bot_paused: true, needs_human: false }).eq('id', conv.id)
        continue
      }
      await handleIncoming(storeId, sock, m)
    }
  })
  return sock
}
export function getSocket(storeId: string) { return sockets.get(storeId) }
