import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Users, UserPlus, ShieldCheck, User as UserIcon, Eye, EyeOff, Trash2, Loader2, Crown } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { listAdminUsers, createAdminUser, updateUserRole, deleteAdminUser, isSuperAdminEmail } from "@/fns/users";
import { AdminLayout } from "@/routes/admin/index";

export const Route = createFileRoute("/admin/usuarios/")({
  head: () => ({ meta: [{ title: "Usuários — Admin Secret Desire" }] }),
  component: AdminUsers,
});

function AdminUsers() {
  const { user, profile, loading } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();

  useEffect(() => {
    if (!loading) {
      if (!user) navigate({ to: "/login" });
      else if (profile && profile.role !== "admin") navigate({ to: "/" });
    }
  }, [user, profile, loading, navigate]);

  const { data: usersList, isLoading: isUsersLoading } = useQuery({
    queryKey: ["admin-users"],
    queryFn: () => listAdminUsers(),
    enabled: !!user && profile?.role === "admin",
  });

  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserRole, setNewUserRole] = useState<"admin" | "customer">("customer");
  const [showNewUserPass, setShowNewUserPass] = useState(false);

  const createUserMut = useMutation({
    mutationFn: () =>
      createAdminUser({
        data: {
          name: newUserName,
          email: newUserEmail,
          password: newUserPassword,
          role: newUserRole,
        },
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast.success(`Usuário "${created.name}" cadastrado como ${created.role === "admin" ? "Administrador" : "Usuário"}!`);
      setNewUserName("");
      setNewUserEmail("");
      setNewUserPassword("");
      setNewUserRole("customer");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao cadastrar usuário"),
  });

  const updateRoleMut = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: "admin" | "customer" }) =>
      updateUserRole({ data: { userId, role, currentAdminId: user?.id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast.success("Papel do usuário atualizado!");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao atualizar papel"),
  });

  const deleteUserMut = useMutation({
    mutationFn: (userId: string) => deleteAdminUser({ data: { userId, currentAdminId: user?.id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast.success("Usuário excluído!");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao excluir usuário"),
  });

  if (loading || !profile) return null;

  return (
    <AdminLayout title="Usuários">
      <div className="max-w-3xl space-y-6">
        <div className="rounded-xl border border-border bg-card p-6">
          <div className="flex items-center justify-between mb-1">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-neon" />
              <h2 className="font-display font-bold">Usuários e Permissões</h2>
            </div>
            <span className="text-xs text-muted-foreground">
              {usersList ? `${usersList.length} usuário(s)` : ""}
            </span>
          </div>
          <p className="text-xs text-muted-foreground mb-5">
            Cadastre novos usuários e defina o papel de acesso (Administrador ou Usuário).
          </p>

          {/* Formulário de novo usuário */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createUserMut.mutate();
            }}
            className="mb-6 rounded-lg border border-border bg-secondary/20 p-4 space-y-4"
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              <UserPlus className="h-4 w-4 text-neon" />
              Cadastrar novo usuário
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Nome</label>
                <input
                  type="text"
                  required
                  placeholder="Nome completo"
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">E-mail</label>
                <input
                  type="email"
                  required
                  placeholder="usuario@exemplo.com"
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Senha (mín. 6 caracteres)</label>
                <div className="relative">
                  <input
                    type={showNewUserPass ? "text" : "password"}
                    required
                    minLength={6}
                    placeholder="••••••"
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    className={`${inputCls} pr-9`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewUserPass((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showNewUserPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Papel</label>
                <select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as "admin" | "customer")}
                  className={inputCls}
                >
                  <option value="customer">Usuário (Cliente)</option>
                  <option value="admin">Administrador</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={createUserMut.isPending}
                className="inline-flex items-center gap-2 rounded-lg bg-neon px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50"
              >
                {createUserMut.isPending ? (
                  <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Cadastrando…</>
                ) : (
                  <><UserPlus className="h-3.5 w-3.5" /> Cadastrar usuário</>
                )}
              </button>
            </div>
          </form>

          {/* Lista de usuários */}
          {isUsersLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-4">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando usuários…
            </div>
          ) : !usersList || usersList.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">Nenhum usuário encontrado.</p>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border overflow-hidden">
              {usersList.map((u) => {
                const isSelf = u.id === user?.id;
                const actorIsSuper = isSuperAdminEmail(user?.email);
                const isLocked =
                  isSelf ||
                  u.isSuperAdmin ||
                  (u.role === "admin" && !actorIsSuper);
                return (
                  <div
                    key={u.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-background/30 hover:bg-secondary/20 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`flex h-9 w-9 flex-none items-center justify-center rounded-full ${
                          u.isSuperAdmin
                            ? "bg-amber-500/20 text-amber-400"
                            : u.role === "admin"
                              ? "bg-neon/15 text-neon"
                              : "bg-secondary text-muted-foreground"
                        }`}
                      >
                        {u.isSuperAdmin ? (
                          <Crown className="h-4 w-4" />
                        ) : u.role === "admin" ? (
                          <ShieldCheck className="h-4 w-4" />
                        ) : (
                          <UserIcon className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">
                          {u.name}
                          {u.isSuperAdmin && (
                            <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-400">
                              Super Admin
                            </span>
                          )}
                          {isSelf && (
                            <span className="ml-2 rounded bg-neon/15 px-1.5 py-0.5 text-[10px] font-bold text-neon">
                              Você
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">{u.email}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={u.role}
                        disabled={isLocked || updateRoleMut.isPending}
                        title={
                          u.isSuperAdmin
                            ? "Super Admin não pode ter o papel alterado"
                            : u.role === "admin" && !actorIsSuper
                              ? "Apenas o Super Admin pode alterar outros administradores"
                              : undefined
                        }
                        onChange={(e) =>
                          updateRoleMut.mutate({
                            userId: u.id,
                            role: e.target.value as "admin" | "customer",
                          })
                        }
                        className="h-9 rounded-md border border-border bg-background/60 px-2.5 text-xs font-medium focus:border-neon focus:outline-none disabled:opacity-60"
                      >
                        <option value="customer">Usuário</option>
                        <option value="admin">Administrador</option>
                      </select>

                      <button
                        type="button"
                        disabled={isLocked || deleteUserMut.isPending}
                        onClick={() => {
                          if (window.confirm(`Excluir o usuário "${u.name}" (${u.email})?`)) {
                            deleteUserMut.mutate(u.id);
                          }
                        }}
                        title={
                          isSelf
                            ? "Você não pode excluir sua própria conta"
                            : u.isSuperAdmin
                              ? "O Super Admin não pode ser excluído"
                              : u.role === "admin" && !actorIsSuper
                                ? "Apenas o Super Admin pode excluir outros administradores"
                                : "Excluir usuário"
                        }
                        className="flex h-9 w-9 items-center justify-center rounded-md border border-border text-muted-foreground hover:border-destructive hover:text-destructive transition-colors disabled:opacity-40 disabled:pointer-events-none"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}

const inputCls =
  "h-10 w-full rounded-md border border-border bg-background/50 px-3 text-sm placeholder:text-muted-foreground/50 focus:border-neon focus:outline-none focus:ring-1 focus:ring-neon transition";
