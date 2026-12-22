# Take Away 191 — Staff Schedule (EN / ITA / DE)

Sistema web de escalas mensais do **Take Away 191** (Dorfstrasse 191, Grindelwald), com suporte a **EN / ITA / DE**, modo impressão **A4 paisagem**, edição rápida e sincronização segura com **Supabase (Login + RLS)**.

---

## Como usar localmente
Basta abrir o arquivo `index.html` no navegador (ou rodar um servidor estático local como `python -m http.server 8191`).

---

## Configurar o Supabase (Login, Funcionários e Escalas)

1. Crie um projeto gratuito em [supabase.com](https://supabase.com).
2. No painel do Supabase, vá em **SQL Editor** → **New query**, cole todo o conteúdo de `supabase/schema.sql` e clique em **Run**.
   - Isso cria as 4 tabelas (`roster_settings`, `staff_members`, `shift_presets`, `schedule_entries`), ativa **Row Level Security (RLS)** e já cadastra automaticamente os **7 funcionários** e os **7 turnos padrão** do Take Away 191.
3. Crie o login da gerência em **Authentication** → **Users** → **Add user** (e-mail e senha).
4. Pegue sua **Project URL** e **Publishable / Anon Key** em **Project Settings** → **API**.
   - **Nunca** use a chave `service_role` / `secret` no frontend.
5. Conecte o app de uma das duas formas:
   - **Direto na interface:** clique no botão **Cloud / Login** no topo do sistema, cole a URL + Publishable Key e faça login com seu e-mail e senha.
   - **Fixo no deploy (Vercel / Netlify / GitHub Pages):** preencha `url` e `publishableKey` no arquivo `supabase-config.js` antes de subir.

---

## Como subir para o GitHub

```bash
git status
git add .
git commit -m "feat: Take Away 191 staff schedule with Supabase auth & sync"
git branch -M main
git remote add origin https://github.com/SEU-USUARIO/SEU-REPO.git
git push -u origin main
```

---

## Funcionalidades
- **Multilíngue:** `EN` · `ITA` · `DE`
- **Edição rápida:** clique na célula (turnos prontos, turno partido, horário livre, intervalo de dias, notas) ou use o **Modo Carimbo** clicando e arrastando.
- **Padrão semanal:** clique no nome do funcionário no topo da coluna.
- **CRUD completo com sincronização automática:** adicionar, editar, reordenar e excluir funcionários, turnos e registros sincroniza automaticamente com o Supabase após o login.
- **Impressão A4 Paisagem** + backup `.json` e exportação `.csv`.
