import { downloadMediaMessage } from '@whiskeysockets/baileys'
import OpenAI from 'openai'
import { supabase } from '../db/supabase.js'

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })

export async function handleIncoming(storeId: string, sock: any, m: any) {
  const phone = m.key.remoteJid?.replace('@s.whatsapp.net', '')
  const pushName = m.pushName || 'Cliente'
  if (!phone || phone.includes('status')) return

  let { data: conv } = await supabase.from('conversations').select('*').eq('store_id', storeId).eq('customer_phone', phone).single()
  if (!conv) {
    const { data } = await supabase.from('conversations').insert({ store_id: storeId, customer_phone: phone, customer_name: pushName }).select().single()
    conv = data
  }
  if (conv.bot_paused) return

  let text = ''
  if (m.message?.audioMessage) {
    const buffer = await downloadMediaMessage(m, 'buffer', {}) as Buffer
    const file = new File([buffer], 'audio.ogg', { type: 'audio/ogg' })
    const r = await openai.audio.transcriptions.create({ file, model: 'whisper-1', language: 'es' })
    text = r.text
  } else if (m.message?.imageMessage) {
    const buffer = await downloadMediaMessage(m, 'buffer', {}) as Buffer
    const base64 = buffer.toString('base64')
    const r = await openai.chat.completions.create({
      model: 'gpt-4o',
      messages: [{ role: 'user', content: [
        { type: 'text', text: 'Analiza este comprobante. Devuelve SOLO JSON: {plataforma, monto, referencia}' },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } }
      ]}]
    })
    const comp = JSON.parse(r.choices[0].message.content || '{}')
    const { data: order } = await supabase.from('orders').select('*').eq('conversation_id', conv.id).order('created_at', { ascending: false }).limit(1).single()
    if (order && Math.abs(order.total - comp.monto) < 100) {
      await supabase.from('orders').update({ payment_status: 'Verificado con comprobante', payment_reference: comp.referencia }).eq('id', order.id)
      await sock.sendMessage(m.key.remoteJid, { text: `¡Listo ${pushName}! Verifiqué tu pago de $${comp.monto} por ${comp.plataforma}. Tu pedido ya está listo para empacar` })
    } else {
      await sock.sendMessage(m.key.remoteJid, { text: `Gracias por el comprobante. Veo $${comp.monto}. ¿Me confirmas si es el total?` })
    }
    return
  } else {
    text = m.message?.conversation || m.message?.extendedTextMessage?.text || ''
  }
  if (!text) return

  await supabase.from('messages').insert({ conversation_id: conv.id, role: 'user', content: text })
  const { data: products } = await supabase.from('products').select('*').eq('store_id', storeId)
  const { data: store } = await supabase.from('stores').select('*').eq('id', storeId).single()
  const { data: history } = await supabase.from('messages').select('*').eq('conversation_id', conv.id).order('created_at', { ascending: false }).limit(10)

  const system = `Eres HookSale, vendedora amable de ${store?.store_name || 'la tienda'} en Colombia. Habla corto, natural. Meta: cerrar venta. Inventario real: ${JSON.stringify(products)}. Pagos: ${JSON.stringify(store?.payment_info)}. Pasos: 1) Pregunta qué quiere 2) Confirma talla/color con stock real 3) Pide nombre, ciudad, dirección, cédula 4) Da total + datos de pago 5) Pide foto del comprobante. Si no sabes, devuelve NEEDS_HUMAN. Nunca inventes stock.`
  const r = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [{ role: 'system', content: system }, ...history.reverse().map((h: any) => ({ role: h.role, content: h.content })), { role: 'user', content: text }]
  })
  const respuesta = r.choices[0].message.content || 'NEEDS_HUMAN'
  if (respuesta === 'NEEDS_HUMAN') {
    await supabase.from('conversations').update({ needs_human: true, bot_paused: true }).eq('id', conv.id)
    return
  }
  await sock.sendMessage(m.key.remoteJid, { text: respuesta })
  await supabase.from('messages').insert({ conversation_id: conv.id, role: 'assistant', content: respuesta })
                                     }
