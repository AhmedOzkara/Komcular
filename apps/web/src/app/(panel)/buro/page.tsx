"use client";

import { Building, Copy, Plus, Trash2, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useApp } from "@/components/app-provider";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorBanner, Modal, PageHeader, Spinner } from "@/components/ui";
import { ROLE_LABEL, UserAvatar } from "@/components/user-avatar";
import { TourTarget } from "@/components/tour";
import { WhatsappConnectCard } from "@/components/whatsapp-connect-card";
import { api, errorText } from "@/lib/api";
import type { Company, OfficeUser, UserRole } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

const ROLES: UserRole[] = ["owner", "smmm", "staff"];
const ROLE_HINT: Record<UserRole, string> = {
  owner: "Kullanıcı ekler, paket seçer; kesin onay verir.",
  smmm: "Belgeleri onaylar ya da reddeder.",
  staff: "Belge yükler, inceler, mükelleften belge ister; kesin onay veremez.",
};

/** Büro ve kullanıcılar (yol haritası 3.1): Netflix tarzı kullanıcılar ve "kim hangi mükellefe bakıyor" paneli. */
export default function OfficePage() {
  const { companies, version, refresh } = useApp();
  const query = useApiData("office", api.getOffice, { version });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<OfficeUser | null>(null);

  if (query.missing) {
    return (
      <>
        <PageHeader title="Büro ve Kullanıcılar" />
        <EmptyState icon={Building} title="Bu sürüm örnek verilerle çalışıyor" description="Büro, kullanıcı ve paket yönetimi gerçek sunucuyla açılır." />
      </>
    );
  }
  const data = query.data;
  const isOwner = data?.me.role === "owner";
  const office = data?.office;

  return (
    <>
      <PageHeader
        title="Büro ve Kullanıcılar"
        description={office ? `${office.name} · ${office.plan.name} paketi` : undefined}
        actions={
          <Link href="/paketler" className="inline-flex h-11 items-center rounded-lg px-4 text-[15px] font-semibold text-lacivert-950 ring-1 ring-inset ring-gri-500 hover:bg-gri-50">
            Paketler
          </Link>
        }
      />
      {query.error && <ErrorBanner message={query.error} onRetry={query.reload} />}
      {!data ? (
        query.loading && <Spinner />
      ) : (
        <div className="space-y-6">
          <div data-tour="buro-kullanim" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <UsageTile label="Kullanıcı" used={data.office.usage.users} max={null} />
            <UsageTile label="Mükellef" used={data.office.usage.companies} max={data.office.plan.maxCompanies} />
            <Card className="p-5">
              <p className="text-sm text-gri-600">Paket</p>
              <p className="mt-1 text-xl font-bold text-lacivert-950">{data.office.plan.name}</p>
              <p className="text-sm text-gri-600">Kullanıcı sayısı sınırsız</p>
            </Card>
          </div>

          <Card tour="buro-kullanicilar">
            <CardHeader
              icon={Users}
              title="Kullanıcılar"
              description={isOwner ? "Bir kullanıcıya tıklayarak rolünü ve baktığı mükellefleri değiştirin." : "Kullanıcıları yalnız büro sahibi düzenler."}
            />
            <ul className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-3 lg:grid-cols-5">
              {data.users.map((u) => (
                <li key={u.id}>
                  <button
                    type="button"
                    disabled={!isOwner}
                    onClick={() => setEditing(u)}
                    className="flex w-full flex-col items-center gap-2 rounded-2xl border border-cizgi bg-white p-4 text-center transition enabled:hover:-translate-y-0.5 enabled:hover:border-lacivert-300 disabled:cursor-default"
                  >
                    <UserAvatar id={u.id} name={u.name} size={64} className="rounded-2xl" />
                    <span className="font-semibold leading-tight text-lacivert-950">{u.name}</span>
                    <Badge tone={u.role === "staff" ? "neutral" : "violet"}>{ROLE_LABEL[u.role]}</Badge>
                    <span className="text-xs text-gri-600">
                      {u.companyIds.length} mükellef{u.id === data.me.id ? " · siz" : ""}
                      {u.isDemo ? " · örnek" : ""}
                    </span>
                  </button>
                </li>
              ))}
              {isOwner && (
                <li>
                  <button
                    type="button"
                    onClick={() => setAdding(true)}
                    className="flex h-full min-h-[170px] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gri-300 text-gri-600 hover:border-lacivert-400 hover:text-lacivert-800"
                  >
                    <Plus className="size-8" aria-hidden />
                    <span className="font-semibold">Kullanıcı ekle</span>
                  </button>
                </li>
              )}
            </ul>
          </Card>

          <TourTarget id="buro-atama">
            <AssignmentPanel users={data.users} companies={companies} />
          </TourTarget>
          <TourTarget id="buro-whatsapp">
            <WhatsappConnectCard />
          </TourTarget>
        </div>
      )}

      {adding && <AddUserModal onClose={() => setAdding(false)} onDone={() => { query.reload(); refresh(); }} />}
      {editing && data && (
        <EditUserModal
          user={editing}
          me={data.me}
          companies={companies}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            query.reload();
            refresh();
          }}
        />
      )}
    </>
  );
}

/** max null ise sınırsız: çubuk gösterilmez. */
function UsageTile({ label, used, max }: { label: string; used: number; max: number | null }) {
  const pct = max === null ? 0 : Math.min(100, Math.round((used * 100) / Math.max(1, max)));
  return (
    <Card className="p-5">
      <p className="text-sm text-gri-600">{label}</p>
      <p className="mt-1 text-xl font-bold text-lacivert-950 tabular">
        {used} <span className="text-base font-medium text-gri-500">/ {max === null ? "sınırsız" : max}</span>
      </p>
      {max !== null && (
        <div className="mt-2 h-2 rounded-full bg-gri-100 ring-1 ring-inset ring-gri-200">
          <div className={pct >= 100 ? "h-2 rounded-full bg-uyari-dolgu" : "h-2 rounded-full bg-lacivert-600"} style={{ width: `${pct}%` }} />
        </div>
      )}
    </Card>
  );
}

/** Hangi kullanıcı hangi mükellefe bakıyor; atanmamış mükellef uyarılır. */
function AssignmentPanel({ users, companies }: { users: OfficeUser[]; companies: Company[] }) {
  const unassigned = companies.filter((c) => !users.some((u) => u.companyIds.includes(c.id)));
  return (
    <Card>
      <CardHeader
        icon={Users}
        title="Kim hangi mükellefe bakıyor?"
        description={unassigned.length > 0 ? `${unassigned.length} mükellefin sorumlusu yok.` : "Her mükellefin bir sorumlusu var."}
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-[15px]">
          <thead className="border-b border-gri-200 bg-gri-50 text-left text-[13px] font-semibold text-gri-600">
            <tr>
              <th className="px-5 py-3">Mükellef</th>
              <th className="px-3 py-3">Sorumlular</th>
              <th className="px-5 py-3 text-right">Bekleyen iş</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gri-100">
            {companies.map((c) => {
              const owners = users.filter((u) => u.companyIds.includes(c.id));
              const open = c.counts.preApproved + c.counts.needsReview + c.counts.invalid + c.counts.missingStatements;
              return (
                <tr key={c.id}>
                  <td className="px-5 py-3 font-semibold text-lacivert-950">{c.name}</td>
                  <td className="px-3 py-3">
                    {owners.length === 0 ? (
                      <Badge tone="warning">Atanmamış</Badge>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        {owners.map((u) => (
                          <span key={u.id} className="inline-flex items-center gap-1.5 text-sm text-gri-700">
                            <UserAvatar id={u.id} name={u.name} size={24} className="rounded-md" />
                            {u.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3 text-right font-bold tabular text-lacivert-950">{open}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

const field = "mt-1 h-10 w-full rounded-lg border border-gri-300 bg-white px-3 text-[15px] font-normal text-lacivert-950";

function RoleSelect({ value, onChange, disabled }: { value: UserRole; onChange: (r: UserRole) => void; disabled?: boolean }) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-sm font-semibold text-gri-700">Rol</legend>
      {ROLES.map((r) => (
        <label key={r} className="flex cursor-pointer items-start gap-2 rounded-lg p-2 ring-1 ring-inset ring-gri-200 has-[:checked]:bg-lacivert-50 has-[:checked]:ring-lacivert-300">
          <input type="radio" name="role" className="mt-1" checked={value === r} onChange={() => onChange(r)} />
          <span>
            <span className="block font-semibold text-lacivert-950">{ROLE_LABEL[r]}</span>
            <span className="block text-sm text-gri-600">{ROLE_HINT[r]}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function AddUserModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRole>("staff");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ user: OfficeUser; temporaryPassword: string | null } | null>(null);

  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.addUser({ name, email, role });
      setCreated(res);
      onDone();
    } catch (e) {
      toast({ tone: "error", title: "Kullanıcı eklenemedi", description: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} dismissable={!busy} icon={UserPlus} title="Kullanıcı ekle" description="Yeni kullanıcı geçici şifreyle giriş yapar.">
      {created ? (
        <div className="space-y-3 p-5">
          <p className="text-[15px] text-lacivert-950">
            <strong>{created.user.name}</strong> eklendi. Geçici şifreyi kendisine iletin; bu pencere kapanınca bir daha gösterilmez.
          </p>
          {created.temporaryPassword && (
            <div className="flex items-center gap-2 rounded-lg bg-gri-50 p-3 ring-1 ring-inset ring-gri-200">
              <code className="flex-1 font-mono text-lg text-lacivert-950">{created.temporaryPassword}</code>
              <Button size="sm" variant="secondary" icon={Copy} onClick={() => void navigator.clipboard?.writeText(created.temporaryPassword!)}>
                Kopyala
              </Button>
            </div>
          )}
          <div className="flex justify-end">
            <Button onClick={onClose}>Tamam</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3 p-5">
          <label className="block text-sm font-semibold text-gri-700">
            Ad soyad
            <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={field} />
          </label>
          <label className="block text-sm font-semibold text-gri-700">
            E-posta
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
          </label>
          <RoleSelect value={role} onChange={setRole} />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Vazgeç
            </Button>
            <Button loading={busy} disabled={!name.trim() || !email.trim()} onClick={save}>
              Ekle
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function EditUserModal({
  user,
  me,
  companies,
  onClose,
  onDone,
}: {
  user: OfficeUser;
  me: OfficeUser;
  companies: Company[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { toast } = useApp();
  const [role, setRole] = useState<UserRole>(user.role);
  const [selected, setSelected] = useState(() => new Set(user.companyIds));
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function save() {
    setBusy(true);
    try {
      if (role !== user.role) await api.updateUser(user.id, { role });
      await api.setAssignments(user.id, [...selected]);
      toast({ tone: "success", title: `${user.name} güncellendi` });
      onDone();
    } catch (e) {
      toast({ tone: "error", title: "Kaydedilemedi", description: errorText(e) });
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`${user.name} silinsin mi? Oturumu kapanır, atamaları kaldırılır.`)) return;
    setBusy(true);
    try {
      await api.deleteUser(user.id);
      toast({ tone: "success", title: `${user.name} silindi` });
      onDone();
    } catch (e) {
      toast({ tone: "error", title: "Silinemedi", description: errorText(e) });
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} dismissable={!busy} icon={Users} title={user.name} description={user.email}>
      <div className="space-y-4 p-5">
        <RoleSelect value={role} onChange={setRole} disabled={busy} />
        <fieldset disabled={busy}>
          <legend className="text-sm font-semibold text-gri-700">Baktığı mükellefler</legend>
          <div className="mt-2 max-h-56 space-y-1 overflow-y-auto">
            {companies.map((c) => (
              <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-gri-50">
                <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
                <span className="text-[15px] text-lacivert-950">{c.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          {user.id !== me.id ? (
            <Button variant="danger" size="sm" icon={Trash2} disabled={busy} onClick={remove}>
              Kullanıcıyı sil
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Vazgeç
            </Button>
            <Button loading={busy} onClick={save}>
              Kaydet
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
