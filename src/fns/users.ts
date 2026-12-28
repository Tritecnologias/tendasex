import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createSupabaseAdmin } from "@/lib/supabase";

export type AdminUserItem = {
  id: string;
  email: string;
  name: string;
  role: "admin" | "customer";
  created_at: string;
};

export const listAdminUsers = createServerFn().handler(async (): Promise<AdminUserItem[]> => {
  const db = createSupabaseAdmin();

  const [authRes, profilesRes] = await Promise.all([
    db.auth.admin.listUsers({ page: 1, perPage: 200 }),
    db.from("profiles").select("id, name, role, created_at"),
  ]);

  if (authRes.error) {
    throw new Error(`Erro ao listar usuários: ${authRes.error.message}`);
  }

  const profileMap = new Map(
    (profilesRes.data ?? []).map((p) => [
      p.id,
      {
        name: p.name ?? "",
        role: (p.role === "admin" ? "admin" : "customer") as "admin" | "customer",
        created_at: p.created_at,
      },
    ]),
  );

  const users: AdminUserItem[] = (authRes.data?.users ?? []).map((u) => {
    const prof = profileMap.get(u.id);
    const metaName = typeof u.user_metadata?.name === "string" ? u.user_metadata.name : "";
    return {
      id: u.id,
      email: u.email ?? "",
      name: prof?.name || metaName || u.email?.split("@")[0] || "Sem nome",
      role: prof?.role ?? "customer",
      created_at: prof?.created_at ?? u.created_at,
    };
  });

  // Administradores primeiro, depois mais recentes
  return users.sort((a, b) => {
    if (a.role !== b.role) return a.role === "admin" ? -1 : 1;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
});

export const createAdminUser = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({
      name: z.string().trim().min(2, "Nome obrigatório (mín. 2 caracteres)"),
      email: z.string().trim().email("E-mail inválido"),
      password: z.string().min(6, "A senha deve ter pelo menos 6 caracteres"),
      role: z.enum(["admin", "customer"]),
    }).parse(input),
  )
  .handler(async ({ data }): Promise<AdminUserItem> => {
    const db = createSupabaseAdmin();

    const { data: created, error } = await db.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      user_metadata: { name: data.name },
    });

    if (error || !created.user) {
      throw new Error(error?.message || "Não foi possível criar o usuário");
    }

    const now = new Date().toISOString();
    const { error: profileError } = await db
      .from("profiles")
      .upsert(
        {
          id: created.user.id,
          name: data.name,
          role: data.role,
          updated_at: now,
        },
        { onConflict: "id" },
      );

    if (profileError) {
      throw new Error(`Usuário criado, mas falhou ao definir papel: ${profileError.message}`);
    }

    return {
      id: created.user.id,
      email: created.user.email ?? data.email,
      name: data.name,
      role: data.role,
      created_at: created.user.created_at ?? now,
    };
  });

export const updateUserRole = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({
      userId: z.string().uuid(),
      role: z.enum(["admin", "customer"]),
      currentAdminId: z.string().optional(),
    }).parse(input),
  )
  .handler(async ({ data }) => {
    if (data.currentAdminId && data.userId === data.currentAdminId && data.role !== "admin") {
      throw new Error("Você não pode remover seu próprio acesso de administrador.");
    }

    const db = createSupabaseAdmin();
    const { error } = await db
      .from("profiles")
      .update({ role: data.role, updated_at: new Date().toISOString() })
      .eq("id", data.userId);

    if (error) {
      throw new Error(`Erro ao atualizar papel: ${error.message}`);
    }
  });

export const deleteAdminUser = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({
      userId: z.string().uuid(),
      currentAdminId: z.string().optional(),
    }).parse(input),
  )
  .handler(async ({ data }) => {
    if (data.currentAdminId && data.userId === data.currentAdminId) {
      throw new Error("Você não pode excluir sua própria conta.");
    }

    const db = createSupabaseAdmin();
    const { error } = await db.auth.admin.deleteUser(data.userId);
    if (error) {
      throw new Error(`Erro ao excluir usuário: ${error.message}`);
    }
  });
