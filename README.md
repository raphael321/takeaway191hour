# Take Away 191 — Staff Schedule (EN / ITA / DE)

Sistema web de escalas mensais do **Take Away 191** (Dorfstrasse 191, Grindelwald), com suporte a **EN / ITA / DE**, modo impressão **A4 paisagem**, edição rápida e sincronização segura com **Supabase (schema `tahour` + Login + RLS)**.

---

## Banco de Dados (Supabase)
- **Projeto:** `https://uxhqrfvzkugdyeeahlnb.supabase.co`
- **Schema dedicado:** `tahour`
- **Tabelas criadas:**
  - `tahour.authorized_users` — controla quem pode acessar as escalas do Take Away 191 (isolado de outros projetos que compartilham o mesmo Supabase)
  - `tahour.roster_settings` — nome, idioma, cálculo de horas e opções de visualização
  - `tahour.staff_members` — funcionários cadastrados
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

### Papéis de acesso
- `owner` e `manager`: veem e editam.
- `staff`: só veem. Para criar, troque `'manager'` por `'staff'` no comando acima.

No banco deste projeto, a regra já foi aplicada em 23/12/2026 (`supabase/migrations/20261223_role_permissions.sql`).

### Como a gravação funciona
- Só as células alteradas são gravadas. Se duas pessoas mudarem a mesma célula, vale a primeira gravada e a outra pessoa recebe um aviso.
- Se a escala não carregar, o app mostra a última cópia do aparelho, sem permitir edição.
- O idioma é escolhido em cada aparelho.
- Não coloque nomes nem turnos reais em `data.js`: esse arquivo pode ser lido sem login.

### Escala automática (Auto-Plan)
Escolha os dias, as pessoas e quantas são necessárias por turno e dia da semana. O app mostra uma prévia e só grava em **Übernehmen**.
- Sempre respeita férias, doença, folgas fixas, turnos que cada um faz, máximo de dias, 50 h por semana, 6 dias seguidos e o descanso mínimo.
- **Revezamento:** pessoas da mesma função (Pizza / Cozinha ou Counter) não ficam livres no mesmo dia, se as regras permitirem. Em grupos grandes, com mais folgas do que dias na semana, vale o menor número possível (4 pessoas: no máximo 2 livres). Isso vale mais do que preencher todos os turnos. A função é escolhida em **Team** ou no painel da pessoa; coringas ficam fora dessa regra.
- **Férias e doença:** pelo botão **Ferien** ou tocando no nome da pessoa dentro do Auto-Plan. O período entra direto na escala, mesmo passando de um mês para outro, e o app procura quem cobre os turnos que ficaram abertos.
- Turnos que ninguém pode fazer aparecem como falta. As horas são divididas pela meta mensal de cada um ou, sem meta, pelos dias por semana.

### Testes
`node --test` (Node 20 ou mais novo)

---

## Como usar localmente
Abra `index.html` no navegador (ou execute `python -m http.server 8191`) e faça login com um e-mail e senha autorizados em `tahour.authorized_users`.
