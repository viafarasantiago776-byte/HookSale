import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import { connectStore } from './wa/connect.js'
import { startJobs } from './jobs/jobs.js'
import { supabase } from './db/supabase.js'

dotenv.config()
const app = express()
app.use(cors())
app.use(express.json({ limit: '10mb' }))

app.post('/api/catalogo-masivo', async (req, res) => {
  const { store_id, texto } = req.body
  const lineas = texto.split('\n').filter(Boolean)
  const productos = lineas.map((l: string) => {
    const [name, price, stock] = l.split('-').map(s => s.trim())
    return { store_id, name, price: parseInt(price) || 0, stock: parseInt(stock) || 0 }
  })
  const { error } = await supabase.from('products').insert(productos)
  if (error) return res.status(400).json({ error })
  res.json({ ok: true, count: productos.length })
})

app.post('/api/conectar/:storeId', async (req, res) => {
  await connectStore(req.params.storeId)
  res.json({ ok: true })
})

app.get('/api/pedidos/:storeId', async (req, res) => {
  const { data } = await supabase.from('orders').select('*').eq('store_id', req.params.storeId).order('created_at', { ascending: false })
  res.json(data)
})

app.get('/api/qr/:storeId', async (req, res) => {
  const { data } = await supabase.from('wa_sessions').select('*').eq('store_id', req.params.storeId).single()
  res.json(data)
})

app.listen(3001, () => { startJobs(); console.log('HookSale Backend en 3001') })
