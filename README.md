# Take Away 191 — Staff Schedule (EN / ITA / DE)

Sistema web de escalas mensais do **Take Away 191** (Dorfstrasse 191, Grindelwald), com suporte a **EN / ITA / DE**, modo impressão **A4 paisagem**, edição rápida e sincronização segura com **Supabase (schema `tahour` + Login + RLS)**.

---

## Banco de Dados (Supabase)
- **Projeto:** `https://uxhqrfvzkugdyeeahlnb.supabase.co`
- **Schema dedicado:** `tahour`
- **Tabelas criadas:**
  - `tahour.authorized_users` — controla quem pode acessar as escalas do Take Away 191 (isolado de outros projetos que compartilham o mesmo Supabase)
  - `tahour.roster_settings` — nome, idioma, cálculo de horas e opções de visualização
  - `tahour.staff_members` — funcionários cadastrados (Alessandro, Vincenzo, Patryk, Anna, Raphael, Vito, Estephania)
  - `tahour.shift_presets` — turnos rápidos (8-14, 8-17, 8-13, 11-20, 13-22, 17-22, 8-13 / 17-22)
  - `tahour.schedule_entries` — registros diários de turnos, folgas (`off`), férias (`vacation`) e atestados (`sick`)

### Ativação obrigatória do schema na API do Supabase (1 clique)
No painel do Supabase → **Project Settings** → **Data API** → **Exposed schemas**, adicione **`tahour`** e clique em **Save**.

### Como adicionar outro usuário com acesso ao sistema
1. Crie o e-mail e senha em **Authentication** → **Users** → **Add user**.
2. Autorize o usuário no schema `tahour` executando no SQL Editor:
   ```sql
   insert into tahour.authorized_users (user_id, email, role)
   select id, email, 'manager' from auth.users where email = 'novo@email.com';
   ```

---

## Como usar localmente
Abra `index.html` no navegador (ou execute `python -m http.server 8191`), clique no botão **Sign In / Anmelden / Accedi** no topo e entre com seu e-mail e senha autorizados (`rpn345@gmail.com`).
