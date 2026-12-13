import cron from 'node-cron'
import { supabase } from '../db/supabase.js'
import { getSocket } from '../wa/connect.js'

export function startJobs() {
  cron.schedule('*/10 * * * *', async () => {
    const { data: convs } = await supabase.from('conversations').select('*, stores(*)').eq('bot_paused', false).lt('followup_count', 2)
    if (!convs) return
    for (const c of convs) {
      const horas = (Date.now() - new Date(c.last_message_at).getTime()) / 3600000
      const limite = c.stores?.followup_hours || 2
      if (horas >= limite) {
        const sock = getSocket(c.store_id)
        if (!sock) continue
        await sock.sendMessage(`${c.customer_phone}@s.whatsapp.net`, { text: `Hola ${c.customer_name}, aún tenemos disponible lo que preguntaste. ¿Te lo aparto antes de que se agote?` })
        await supabase.from('conversations').update({ followup_count: c.followup_count + 1, last_message_at: new Date().toISOString() }).eq('id', c.id)
      }
    }
  })
  cron.schedule('0 20 * * *', async () => {
    const { data: stores } = await supabase.from('stores').select('*')
    const hoy = new Date().toISOString().slice(0, 10)
    for (const s of stores || []) {
      const { data: orders } = await supabase.from('orders').select('*').eq('store_id', s.id).gte('created_at', hoy)
      const total = (orders || []).reduce((a: number, o: any) => a + o.total, 0)
      const sock = getSocket(s.id)
      if (!sock) continue
      await sock.sendMessage(`${s.owner_phone}@s.whatsapp.net`, { text: `Resumen HookSale de hoy\nTotal vendido: $${total}\nPedidos: ${orders?.length || 0}` })
    }
  })
}
