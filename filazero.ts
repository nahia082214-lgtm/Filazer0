'use client';
import { createClient } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';

export const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://localhost:54321', // evita fallo de prerender sin .env
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sin-configurar');

let pending: Promise<void> | null = null;
export function ensureSession() {
  pending ??= (async () => {
    const { data } = await db.auth.getSession();
    if (data.session) return;
    const { error } = await db.auth.signInAnonymously();
    if (error) throw error;
  })().finally(() => { pending = null; });
  return pending;
}

export type Queue = 'general' | 'priority' | 'express_cashier' | 'customer_service';
export const QUEUES: Record<Queue, string> = { general: 'Fila general', priority: 'Preferencial', express_cashier: 'Caja rápida', customer_service: 'Atención al cliente' };
export type Place = { id: string; name: string; category: string; lat: number; lng: number; current_wait_minutes: number | null; recent_users: number; last_reported_at: string | null };

export const ago = (d: string) => Math.max(0, Math.round((Date.now() - Date.parse(d)) / 60000));
export const isStale = (p: Place) => !p.last_reported_at || ago(p.last_reported_at) > 60;
export const color = (p: Place) => {
  const m = p.current_wait_minutes;
  if (isStale(p) || m === null) return '#5c5f59';
  return m <= 10 ? '#08783c' : m <= 25 ? '#b45309' : '#c9362f';
};

export const locate = () => new Promise<GeolocationPosition>((ok, fail) =>
  navigator.geolocation.getCurrentPosition(ok, () => fail(new Error('Activa la ubicación para continuar')), { enableHighAccuracy: true, timeout: 10000 }));

export async function sendReport(place: string, wait: number, method: 'manual_input' | 'live_stopwatch', queue: Queue, counters: number | null) {
  const { coords } = await locate();
  await ensureSession();
  const { data, error } = await db.rpc('submit_report', { p_place: place, p_wait: wait, p_method: method, p_queue: queue, p_counters: counters, p_lat: coords.latitude, p_lng: coords.longitude });
  if (error) throw new Error(error.message);
  return data ? 'Recibido. Se publicará cuando otra persona lo confirme.' : 'Tiempo publicado. ¡Gracias!';
}

// Fase 3: carga inicial + Realtime
export function usePlaces() {
  const [places, set] = useState<Place[]>([]);
  const [, tick] = useState(0);
  useEffect(() => {
    const load = () => db.from('places').select('*').then(({ data }) => data && set(data as Place[]));
    const channel = db.channel('places')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'places' }, ({ eventType, new: n, old }) =>
        set(list => eventType === 'DELETE' ? list.filter(p => p.id !== (old as Place).id)
          : [...list.filter(p => p.id !== (n as Place).id), n as Place]))
      .subscribe(status => { if (status === 'SUBSCRIBED') load(); }); // también al reconectar
    load();
    const t = setInterval(() => tick(x => x + 1), 60000);
    return () => { clearInterval(t); db.removeChannel(channel); };
  }, []);
  return places;
}
