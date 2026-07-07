<<<<<<< HEAD
# Cai na Prova

Marketplace brasileiro de aulas particulares. **Responsáveis** contratam e pagam aulas de **Professores** de forma antecipada via **Mercado Pago**; a plataforma retém 20% de comissão (split imediato) e reembolsa automaticamente quando a aula é recusada ou cancelada.

Este é um **monorepo pnpm** com três partes:

| Pasta | O que é | Tecnologia |
| --- | --- | --- |
| `artifacts/cai-na-prova` | Aplicativo mobile (Android/iOS) e versão web | Expo / React Native |
| `artifacts/api-server` | Servidor da API (regras de negócio, pagamentos, banco) | Express 5 |
| `artifacts/mockup-sandbox` | Ambiente interno de prototipagem de UI (não é parte do produto) | Vite |
| `lib/*` | Bibliotecas compartilhadas (banco, contrato da API, preços, etc.) | TypeScript |

> **Importante:** não existe um "site" separado. A versão web é o **mesmo app** Expo compilado para o navegador (React Native Web).

---

## 1. Pré-requisitos

- **Node.js 24+** e **pnpm 10+** (`npm install -g pnpm`)
- **PostgreSQL** (banco de dados)
- Contas/credenciais:
  - **Firebase** (autenticação) — arquivo de conta de serviço
  - **Mercado Pago** (pagamentos) — aplicação de marketplace
  - **Conta Expo** (grátis) — necessária **apenas** para gerar os apps mobile (APK/AAB/IPA)
  - **Apple Developer** (US$ 99/ano) — necessária **apenas** para gerar o app de iOS

Instale as dependências uma única vez, na raiz do projeto:

```bash
pnpm install
```

---

## 2. Variáveis de ambiente

Configure estas variáveis antes de rodar a API:

| Variável | Descrição |
| --- | --- |
| `DATABASE_URL` | String de conexão do PostgreSQL |
| `SESSION_SECRET` | Segredo aleatório (também deriva a chave que criptografa os tokens do Mercado Pago) |
| `FIREBASE_SERVICE_ACCOUNT` | JSON da conta de serviço do Firebase (em uma linha) |
| `MERCADO_PAGO_ACCESS_TOKEN` | Access token do Mercado Pago |
| `MERCADO_PAGO_CLIENT_ID` | Client ID da aplicação Mercado Pago |
| `MERCADO_PAGO_CLIENT_SECRET` | Client Secret da aplicação Mercado Pago |
| `MERCADO_PAGO_WEBHOOK_SECRET` | Segredo para validar a assinatura dos webhooks |
| `MP_COMMISSION_RATE` | Taxa de comissão (ex.: `0.20` para 20%) |

### Variáveis do app (client) — obrigatórias para os builds

Estas variáveis começam com `EXPO_PUBLIC_` e são **embutidas no app no momento do build** (web e mobile). Sem elas, o app compilado **abre mas não faz login nem carrega dados**. Modelo em `artifacts/cai-na-prova/.env.example` — copie para `.env` e preencha:

```bash
cp artifacts/cai-na-prova/.env.example artifacts/cai-na-prova/.env
```

| Variável | Descrição |
| --- | --- |
| `EXPO_PUBLIC_DOMAIN` | Host da API **sem** `https://` (ex.: `api.seu-dominio.com`). Obrigatório no mobile. No web pode ficar vazio se o site for servido na mesma origem da API. |
| `EXPO_PUBLIC_FIREBASE_API_KEY` | Config web do Firebase |
| `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN` | Config web do Firebase |
| `EXPO_PUBLIC_FIREBASE_PROJECT_ID` | Config web do Firebase |
| `EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET` | Config web do Firebase |
| `EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Config web do Firebase |
| `EXPO_PUBLIC_FIREBASE_APP_ID` | Config web do Firebase |
| `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` | Login com Google (opcional) |
| `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID` | Login com Google (opcional) |
| `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` | Login com Google (opcional) |

> **Importante:** o `.env` local é lido automaticamente pelo Expo em `dev` e no `build:web`, **mas não** pelos builds na nuvem (EAS). Para os apps mobile, preencha os mesmos valores no bloco `env` de cada perfil em `artifacts/cai-na-prova/eas.json` (ou use `eas env:create`).

Aplique o schema do banco (apenas em desenvolvimento):

```bash
pnpm --filter @workspace/db run push
```

---

## 3. Rodar em desenvolvimento

Abra dois terminais:

```bash
# Terminal 1 — API (porta 5000)
pnpm --filter @workspace/api-server run dev

# Terminal 2 — App (Expo)
pnpm --filter @workspace/cai-na-prova run dev
```

O Expo abre um QR Code: use o aplicativo **Expo Go** no celular, ou pressione `w` para abrir no navegador / `a` para o emulador Android.

Comandos úteis:

```bash
pnpm run typecheck   # checagem de tipos em todo o monorepo
pnpm run build       # typecheck + build de todos os pacotes
```

---

## 4. Versão WEB (abre no navegador)

Antes, garanta que o `.env` do app está preenchido (veja a seção 2) — ele é lido automaticamente no build. Depois gere o build estático de produção:

```bash
pnpm --filter @workspace/cai-na-prova run build:web
```

O resultado fica em **`artifacts/cai-na-prova/dist/`** (`index.html` + assets). Para testar localmente:

```bash
npx serve artifacts/cai-na-prova/dist
```

Depois é só publicar essa pasta em qualquer hospedagem de sites estáticos (Vercel, Netlify, Cloudflare Pages, S3, ou o próprio Replit).

> **Como o web encontra a API:** por padrão o app web chama a API em **`/api` na mesma origem** do site. Ou seja, sirva o conteúdo de `dist/` no mesmo domínio em que a API responde (ou coloque um proxy de `/api` para o servidor da API).
>
> Para apontar o build web para uma API em **outro domínio**, defina a variável no momento do build:
>
> ```bash
> EXPO_PUBLIC_DOMAIN=api.seudominio.com pnpm --filter @workspace/cai-na-prova run build:web
> ```

---

## 5. Versão MOBILE (Android e iOS) via EAS

Os apps assinados (`.apk`, `.aab`, `.ipa`) são gerados na **nuvem da Expo (EAS Build)** — não é possível gerá-los dentro do Replit. Faça isso na sua máquina.

**Antes de tudo**, faça login na sua conta Expo (grátis):

```bash
pnpm dlx eas-cli login
```

**Preencha as variáveis do app** no bloco `env` dos perfis `preview` e `production` em `artifacts/cai-na-prova/eas.json` (os valores vêm com espaços reservados como `SUA_FIREBASE_API_KEY`). Sem isso o app instalado abre mas não conecta à API nem ao Firebase.

Comandos prontos (rode a partir de `artifacts/cai-na-prova`, ou use `--filter` a partir da raiz):

```bash
# APK Android (instala direto no aparelho, ideal para testes)
pnpm --filter @workspace/cai-na-prova run build:android:apk

# AAB Android (formato exigido pela Google Play Store)
pnpm --filter @workspace/cai-na-prova run build:android

# IPA iOS (requer conta Apple Developer paga)
pnpm --filter @workspace/cai-na-prova run build:ios
```

Na primeira execução o EAS também:

- **Cria/vincula um projeto Expo** para este app (aceite quando perguntado) e grava o `projectId` em `app.json`.
- Pede para **gerar e guardar as credenciais** de assinatura (keystore do Android / certificados da Apple) — responda **sim** e ele cuida de tudo.
- Como o `.zip` não inclui histórico do Git, rode `git init` na pasta extraída antes do build (ou use `EAS_NO_VCS=1` no comando).

Ao terminar, o EAS mostra um link para baixar o arquivo gerado (`.apk`/`.aab`/`.ipa`).

Os perfis de build ficam em `artifacts/cai-na-prova/eas.json`:

- `preview` → APK para distribuição interna/teste
- `production` → AAB (Android) e Release (iOS) para as lojas

### Publicar nas lojas

```bash
# Enviar para a Google Play
pnpm dlx eas-cli submit --platform android --profile production

# Enviar para a App Store
pnpm dlx eas-cli submit --platform ios --profile production
```

---

## 6. Nome, ícone e splash do app

Configurados em `artifacts/cai-na-prova/app.json`:

- **Nome:** Cai na Prova
- **Ícone / Splash / Favicon:** `artifacts/cai-na-prova/assets/images/icon.png`
- **Cor de fundo do splash:** `#2563EB`
- **Identificadores:** iOS `com.cainaprova.app` / Android `com.cainaprova.app`

Para trocar o ícone, substitua `assets/images/icon.png` (imagem quadrada, recomendado 1024×1024) e gere o build novamente.

---

## 7. Resumo: o que dá para gerar onde

| Entrega | Onde é gerado | Precisa de conta paga? |
| --- | --- | --- |
| Código-fonte completo (.zip) | Aqui mesmo | Não |
| Build web (`dist/`) | Aqui mesmo / sua máquina | Não |
| APK / AAB Android | Nuvem EAS (Expo) | Conta Expo grátis |
| IPA iOS | Nuvem EAS (Expo) | Expo grátis + Apple Developer (US$ 99/ano) |

---

## Documentação adicional

- `replit.md` — visão geral da arquitetura e decisões de projeto
- Skill `pnpm-workspace` — estrutura do monorepo e detalhes de TypeScript
=======
# Cai-na-Prova
>>>>>>> 6781e1c01fd69514932142179f8559b78a160c4c
