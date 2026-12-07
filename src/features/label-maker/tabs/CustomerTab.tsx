import { useState } from 'react'
import { customerKey } from '../../../shared/inventory/customers.ts'
import { listCustomers } from '../../../shared/inventory/repo.ts'
import { ClearableInput } from '../../../shared/ui/ClearableInput.tsx'
import { Button, Card, Field, inputClass, Notice, useLoad } from '../../../shared/ui/ui.tsx'
import { BlockEditor } from '../BlockEditor.tsx'
import { CUST_DEFAULT, CUST_FIELDS, custItems, MAX_QTY, normalizePicks, type CustPick } from '../customerLabel.ts'
import { LabelSheets } from '../LabelBlocks.tsx'
import { Modal } from '../Modal.tsx'
import { paperOf, perSheet } from '../model.ts'
import { PrintBar } from '../PrintBar.tsx'
import { readJson, useStoredTemplate, writeJson } from '../templateStore.ts'

const PICKS_KEY = 'wa.label.cust.picks'

export default function CustomerTab() {
  const list = useLoad(listCustomers, [])
  const customers = list.data ?? []
  const [t, setT] = useStoredTemplate('wa.label.v2.cust', CUST_DEFAULT)
  const [picks, setPicksState] = useState<CustPick[]>(() => normalizePicks(readJson(PICKS_KEY)))
  const setPicks = (fn: (p: CustPick[]) => CustPick[]) => setPicksState((prev) => { const v = fn(prev); writeJson(PICKS_KEY, v); return v })
  const [q, setQ] = useState('')
  const [skip, setSkip] = useState(0)
  const [layoutOpen, setLayoutOpen] = useState(false)
  const per = perSheet(paperOf(t))

  const picked = new Set(picks.map((p) => customerKey(p.code)))
  const needle = q.trim().toLowerCase()
  const matches = customers
    .filter((c) => !picked.has(customerKey(c.code)))
    .filter((c) => !needle || `${c.code} ${c.name} ${c.short_name}`.toLowerCase().includes(needle))
    .slice(0, 30)
  const nameOf = (code: string) => customers.find((c) => customerKey(c.code) === customerKey(code))
  const items = custItems(picks, customers)
  const setQty = (code: string, qty: number) => setPicks((ps) => ps.map((p) => (p.code === code ? { ...p, qty: Math.min(MAX_QTY, Math.max(0, qty)) } : p)))

  return (
    <div className="space-y-4">
      <div className="no-print space-y-4">
        <Card className="space-y-3">
          <p className="text-sm text-slate-600">Tem 2 dòng canh giữa: <b>tên khách</b> và <b>mã khách</b>, lấy từ danh bạ Khách hàng. Mặc định khổ <b>{CUST_DEFAULT.paper!.name}</b>; đổi khổ ở nút Trình bày.</p>
          <Field label="Thêm khách (gõ mã / tên rồi bấm vào khách)">
            <ClearableInput wrapClass="block" className={inputClass} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Gõ để lọc…" />
          </Field>
          {list.error && <Notice kind="error">{list.error}</Notice>}
          {!list.loading && customers.length === 0 && <Notice kind="warn">Chưa có khách hàng nào. Thêm khách ở mục Khách hàng.</Notice>}
          {matches.length > 0 && (
            <ul className="max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
              {matches.map((c) => (
                <li key={c.code}>
                  <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left hover:bg-slate-50"
                    onClick={() => { setPicks((ps) => [...ps, { code: c.code, qty: 1 }]); setQ('') }}>
                    <span><b>{c.name}</b> <span className="text-slate-500">· {c.code}</span></span>
                    <span className="text-brand-700">+ Thêm</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {picks.length > 0 && (
          <Card className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">Khách cần in ({picks.length})</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setPicks((ps) => ps.map((p) => ({ ...p, qty: 1 })))}>Mỗi khách 1 tem</Button>
                <Button kind="danger" onClick={() => setPicks(() => [])}>Bỏ hết</Button>
              </div>
            </div>
            <ul className="divide-y divide-slate-100">
              {picks.map((p) => {
                const c = nameOf(p.code)
                return (
                  <li key={p.code} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="min-w-40 flex-1">{c ? <><b>{c.name}</b> <span className="text-slate-500">· {c.code}</span></> : <span className="text-amber-700">{p.code} (không còn trong danh bạ)</span>}</span>
                    <label className="flex items-center gap-2 text-sm">
                      Số tem
                      <input type="number" min={0} max={MAX_QTY} inputMode="numeric" className="min-h-11 w-20 rounded-lg border border-slate-300 px-2 text-base"
                        value={p.qty} onChange={(e) => setQty(p.code, Math.floor(Number(e.target.value) || 0))} />
                    </label>
                    {per > 1 && <Button onClick={() => setQty(p.code, per)}>Cả tờ ({per})</Button>}
                    <Button kind="danger" aria-label={`Bỏ ${p.code}`} onClick={() => setPicks((ps) => ps.filter((x) => x.code !== p.code))}>Bỏ</Button>
                  </li>
                )
              })}
            </ul>
          </Card>
        )}

        <Button className="w-full justify-between" onClick={() => setLayoutOpen(true)}>
          <span>Trình bày: khổ giấy, cỡ chữ, căn máy in…</span>
          <span className="truncate text-sm font-normal text-slate-500">{paperOf(t).name}</span>
        </Button>
        <PrintBar t={t} count={items.length} skip={skip} setSkip={setSkip} />
      </div>

      <LabelSheets t={t} defs={CUST_FIELDS} items={items} skip={skip} />

      {layoutOpen && (
        <Modal title="Trình bày tem khách hàng" onClose={() => setLayoutOpen(false)} wide>
          <BlockEditor t={t} defs={CUST_FIELDS} def={CUST_DEFAULT} onChange={setT} namedKey="wa.label.v2.cust.named" />
          <Button kind="primary" className="w-full" onClick={() => setLayoutOpen(false)}>Xong</Button>
        </Modal>
      )}
    </div>
  )
}
