import { useState, type ReactNode } from 'react'
import { customerKey } from '../../../shared/inventory/customers.ts'
import { addCustomer, listCustomers } from '../../../shared/inventory/repo.ts'
import { ClearableInput } from '../../../shared/ui/ClearableInput.tsx'
import { Button, Field, inputClass, Notice, useLoad, usePersisted } from '../../../shared/ui/ui.tsx'
import { PrintBar } from '../PrintBar.tsx'
import { BlockEditor } from '../BlockEditor.tsx'
import { useStoredTemplate } from '../templateStore.ts'
import { LabelSheets, type LabelItem } from '../LabelBlocks.tsx'
import { paperOf } from '../model.ts'
import { Modal } from '../Modal.tsx'
import {
  emptyDraft, EMPTY_SENDER, migrateOldAddressPrefs, normalizeDraft, packageCount, recipientFromCustomer, SHIP_DEFAULT,
  SHIP_DRAFT_KEY, SHIP_FIELDS, shipBlocker, shipValues, type Recipient, type Sender, type ShipDraft,
} from '../shipping.ts'

const TEMPLATE_KEY = 'wa.label.v2.ship'
const NAMED_KEY = 'wa.label.v2.ship.named'
const OLD_KEY = 'wa.label.address'
const CARRIERS_KEY = 'wa.label.ship.carriers'

function loadDraft(): ShipDraft {
  try {
    const raw = localStorage.getItem(SHIP_DRAFT_KEY)
    if (raw) return normalizeDraft(JSON.parse(raw))
    const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? 'null') as { code?: unknown; note?: unknown } | null
    const d = emptyDraft()
    if (old && typeof old.code === 'string') d.customerCode = old.code
    if (old && typeof old.note === 'string') d.note = old.note
    return d
  } catch {
    return emptyDraft()
  }
}

function legacyTemplate() {
  try {
    return migrateOldAddressPrefs(JSON.parse(localStorage.getItem(OLD_KEY) ?? 'null'))
  } catch {
    return null
  }
}

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const rcpEmpty = (r: Recipient) => !r.name.trim() && !r.address.trim() && !r.contact.trim() && !r.phone.trim()

function Section({ title, open, children, hint }: { title: string; open?: boolean; children: ReactNode; hint?: string }) {
  return (
    <details open={open} className="group rounded-xl bg-white shadow-sm">
      <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 py-2 font-semibold">
        <span>{title}</span>
        {hint && <span className="truncate text-sm font-normal text-slate-500">{hint}</span>}
      </summary>
      <div className="space-y-3 border-t border-slate-100 p-4">{children}</div>
    </details>
  )
}

export default function ShippingTab() {
  const list = useLoad(listCustomers, [])
  const customers = list.data ?? []
  const [draft, setDraftState] = useState<ShipDraft>(loadDraft)
  const setDraft = (fn: (d: ShipDraft) => ShipDraft) => setDraftState((prev) => {
    const v = fn(prev)
    try { localStorage.setItem(SHIP_DRAFT_KEY, JSON.stringify(v)) } catch { /* bỏ qua */ }
    return v
  })
  const [sender, setSender] = usePersisted<Sender>('wa.label.sender', EMPTY_SENDER)
  const [carriers, setCarriers] = usePersisted<{ list: string[] }>(CARRIERS_KEY, { list: [] })
  const [t, setT] = useStoredTemplate(TEMPLATE_KEY, SHIP_DEFAULT, legacyTemplate)
  const [q, setQ] = useState('')
  const [skip, setSkip] = useState(0)
  const [layoutOpen, setLayoutOpen] = useState(false)
  const [newCode, setNewCode] = useState('')
  const [saveMsg, setSaveMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)

  const customer = draft.customerCode ? customers.find((c) => customerKey(c.code) === customerKey(draft.customerCode)) : undefined
  // Chưa sửa tay người nhận thì lấy từ danh bạ (không cần effect đồng bộ).
  const rcp: Recipient = rcpEmpty(draft.rcp) && customer ? recipientFromCustomer(customer) : draft.rcp
  const needle = q.trim().toLowerCase()
  const matches = needle
    ? customers.filter((c) => `${c.code} ${c.name} ${c.short_name} ${c.phone1} ${c.phone2}`.toLowerCase().includes(needle)).slice(0, 50)
    : customers.slice(0, 50)

  const full = { ...draft, rcp }
  const n = packageCount(draft.packages)
  const items: LabelItem[] = Array.from({ length: n }, (_, i) => ({ key: `k${i + 1}`, values: shipValues(full, sender, i + 1, n) }))
  const blocker = shipBlocker(full)

  const upd = (patch: Partial<ShipDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const updRcp = (patch: Partial<Recipient>) => setDraft((d) => ({ ...d, rcp: { ...rcp, ...patch } }))

  function pickCustomer(code: string) {
    const c = customers.find((x) => customerKey(x.code) === customerKey(code))
    setDraft((d) => ({ ...d, customerCode: c?.code ?? '', rcp: c ? recipientFromCustomer(c) : { name: '', address: '', contact: '', phone: '' } }))
    setSaveMsg(null)
  }

  async function saveToContacts() {
    const err = await addCustomer({ code: newCode, name: rcp.name, delivery_address: rcp.address, contact: rcp.contact, phone1: rcp.phone })
    if (err) return setSaveMsg({ kind: 'error', text: err })
    setSaveMsg({ kind: 'info', text: `Đã lưu "${rcp.name}" vào danh bạ khách (${newCode.trim()}).` })
    upd({ customerCode: newCode.trim() })
    setNewCode('')
    list.reload()
  }

  function rememberCarrier() {
    const c = draft.carrier.trim()
    if (c) setCarriers((p) => ({ list: [c, ...p.list.filter((x) => x.toLowerCase() !== c.toLowerCase())].slice(0, 10) }))
  }

  const text = (label: string, value: string, on: (v: string) => void, extra: { placeholder?: string; type?: string; list?: string; inputMode?: 'decimal' | 'numeric' } = {}) => (
    <Field label={label}>
      {extra.type === 'date' || extra.list
        ? <input className={inputClass} type={extra.type ?? 'text'} list={extra.list} value={value} placeholder={extra.placeholder} onChange={(e) => on(e.target.value)} />
        : <ClearableInput wrapClass="block" className={inputClass} value={value} placeholder={extra.placeholder} inputMode={extra.inputMode} onChange={(e) => on(e.target.value)} />}
    </Field>
  )

  return (
    <div className="space-y-4">
      <div className="no-print space-y-3">
        <Section title="1. Người nhận" open hint={rcp.name || 'Chưa chọn'}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tìm trong danh bạ khách (mã / tên / SĐT)">
              <ClearableInput wrapClass="block" className={inputClass} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Gõ để lọc…" />
            </Field>
            <Field label="Khách hàng">
              <select className={inputClass} value={customer?.code ?? ''} onChange={(e) => pickCustomer(e.target.value)}>
                <option value="">— Nhập tay / khách mới —</option>
                {customer && !matches.includes(customer) && <option value={customer.code}>{customer.code} · {customer.name}</option>}
                {matches.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
              </select>
            </Field>
          </div>
          {list.error && <Notice kind="error">{list.error}</Notice>}
          {draft.customerCode && !customer && !list.loading && <Notice kind="warn">Khách {draft.customerCode} không còn trong danh bạ. Thông tin bên dưới vẫn dùng được.</Notice>}
          <div className="grid gap-3 sm:grid-cols-2">
            {text('Tên người nhận *', rcp.name, (v) => updRcp({ name: v }))}
            {text('SĐT', rcp.phone, (v) => updRcp({ phone: v }))}
            {text('Địa chỉ giao *', rcp.address, (v) => updRcp({ address: v }))}
            {text('Người liên hệ', rcp.contact, (v) => updRcp({ contact: v }))}
          </div>
          {customer && <p className="text-sm text-slate-500">Sửa ở đây chỉ áp dụng cho nhãn này; danh bạ khách không đổi.</p>}
          {!customer && rcp.name.trim() && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Mã KH mới để lưu vào danh bạ">
                <input className={`${inputClass} sm:!w-48`} value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="VD: KH-0123" />
              </Field>
              <Button disabled={!newCode.trim()} onClick={saveToContacts}>Lưu vào danh bạ</Button>
            </div>
          )}
          {saveMsg && <Notice kind={saveMsg.kind}>{saveMsg.text}</Notice>}
        </Section>

        <Section title="2. Đơn hàng & kiện" open hint={`${n} kiện`}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {text('Mã đơn / chứng từ', draft.orderCode, (v) => upd({ orderCode: v }), { placeholder: 'DH-0001' })}
            <Field label="Số kiện (in mỗi kiện 1 nhãn)">
              <input className={inputClass} type="number" min={1} max={500} inputMode="numeric" value={draft.packages} onChange={(e) => upd({ packages: e.target.value })} />
            </Field>
            {text('Khối lượng (kg hoặc ghi rõ)', draft.weight, (v) => upd({ weight: v }), { inputMode: 'decimal', placeholder: '25,5' })}
            <Field label="Ngày gửi">
              <div className="flex gap-2">
                <input className={inputClass} type="date" value={draft.date} onChange={(e) => upd({ date: e.target.value })} />
                <Button onClick={() => upd({ date: today() })}>Hôm nay</Button>
              </div>
            </Field>
            {text('Nhà vận tải', draft.carrier, (v) => upd({ carrier: v }), { list: 'wa-label-carriers' })}
            {text('Thu hộ (COD)', draft.cod, (v) => upd({ cod: v }), { placeholder: '1.500.000 đ' })}
          </div>
          <datalist id="wa-label-carriers">{carriers.list.map((c) => <option key={c} value={c} />)}</datalist>
          <div className="flex flex-wrap gap-x-5">
            {([['fragile', 'Dễ vỡ'], ['upright', 'Không lật ngược'], ['dry', 'Tránh ẩm']] as const).map(([k, label]) => (
              <label key={k} className="flex min-h-10 items-center gap-2">
                <input type="checkbox" className="size-5" checked={draft.flags[k]} onChange={(e) => upd({ flags: { ...draft.flags, [k]: e.target.checked } })} />
                {label}
              </label>
            ))}
          </div>
          {text('Ghi chú', draft.note, (v) => upd({ note: v }))}
          <div className="space-y-2">
            <p className="text-sm font-medium text-slate-700">Trường tự đặt (tên trường để trống thì chỉ in giá trị)</p>
            {draft.custom.map((c, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
                <input className={inputClass} aria-label={`Tên trường ${i + 1}`} placeholder={`Tên trường ${i + 1}, VD: Số PO`} value={c.label}
                  onChange={(e) => upd({ custom: draft.custom.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)) })} />
                <input className={inputClass} aria-label={`Giá trị trường ${i + 1}`} placeholder="Giá trị" value={c.value}
                  onChange={(e) => upd({ custom: draft.custom.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)) })} />
              </div>
            ))}
          </div>
          <Button onClick={() => setDraft(() => emptyDraft())}>Xoá nội dung nhãn (giữ người gửi)</Button>
        </Section>

        <Section title="3. Người gửi" hint={sender.name || 'Chưa nhập'} open={!sender.name}>
          <p className="text-sm text-slate-500">Nhập một lần, tự điền vào mọi nhãn. Đổi lúc nào cũng được.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            {text('Tên công ty / kho', sender.name, (v) => setSender((s) => ({ ...s, name: v })))}
            {text('Địa chỉ', sender.address, (v) => setSender((s) => ({ ...s, address: v })))}
            {text('SĐT', sender.phone, (v) => setSender((s) => ({ ...s, phone: v })))}
          </div>
        </Section>

        <Button className="w-full justify-between" onClick={() => setLayoutOpen(true)}>
          <span>4. Trình bày: khổ giấy, thứ tự, cỡ chữ…</span>
          <span className="truncate text-sm font-normal text-slate-500">{paperOf(t).name}</span>
        </Button>

        {blocker && <Notice kind="warn">{blocker}</Notice>}
        <PrintBar t={t} count={n} skip={skip} setSkip={setSkip} blocker={blocker} beforePrint={rememberCarrier} />
      </div>

      {!blocker && <LabelSheets t={t} defs={SHIP_FIELDS} items={items} skip={skip} />}

      {layoutOpen && (
        <Modal title="Trình bày nhãn giao hàng" onClose={() => setLayoutOpen(false)} wide>
          <BlockEditor t={t} defs={SHIP_FIELDS} def={SHIP_DEFAULT} onChange={setT} namedKey={NAMED_KEY} perPageOptions={[1, 2, 4]} />
          <Button kind="primary" className="w-full" onClick={() => setLayoutOpen(false)}>Xong</Button>
        </Modal>
      )}
    </div>
  )
}
