# CLAUDE.md — nep-app

> Guia de contexto e diretivas operacionais do NEP.app.
> Cumprimento estritamente obrigatório em todas as sessões.
> Mapeamento detalhado de ficheiros/pastas em `ARQUITETURA.md`.

---

## ⏳ PENDENTES PARA A PRÓXIMA CONVERSA (Lembrar a Teresa)

1. **Sinais de hoje — novos sinais (a partir de ~início de janeiro de 2027):** quando houver ~50 dias com registos, juntar à previsão (a) a **intenção** e o **"Como?"** de ONTEM, agrupados em 3–5 sinais (nunca um por botão: com ~100 dias, 35 sinais = "padrões" por acaso) e (b) o **"como acordaste" de HOJE** (registo de bem-estar `source: 'wake'` do novo ciclo), que é do próprio dia mas vem antes da maior parte dos consumos. Dias antes de 14-11-2026 (intenção) ficam sem valor, nunca "sem intenção". Tudo fica no telemóvel (nunca no research). Testar como hoje (walk-forward, ρ e p) e dizer à Teresa o resultado, mesmo que não preveja. Contexto: v9.3.0 já compara cada dia com a última semana dela.
2. **Diário como disfarce (ideia, por decidir):** a Teresa não quer um diário que só finge. Só lhe interessa se der mesmo para escrever e o texto for parar aos Pensamentos. Não fazer sem ela pedir; primeiro quer rever o que a app já tem.
3. **Rever o que a app já tem (pedido a 24-12-2026):** "tem coisas a mais". Antes de acrescentar funções, propor o que juntar, esconder ou tirar. Feito: limpeza (v9.13.0), Padrões e Histórico (v9.14.0), revisão da app toda (v9.15.0). No guia de redução de danos, os dois números sem fonte saíram na v9.15.2 (decisão da Teresa, 24-12-2026): não pôr números no guia sem fonte. Na v9.16.1 três frases sem fonte foram trocadas por frases com estudos (referências no README). A pergunta "esqueceste-te de pesar?" passou para depois de guardar a pesagem e para o Histórico (v9.14.1). O Início antigo ("A de sempre") **saiu na v9.16.0**; com ele saíram as novidades e as estratégias do Início (a coleção `copingStrategies` continua guardada e no backup; nenhum campo foi tirado). Mudar o PIN: a Teresa decidiu não fazer botão (24-12-2026); o guia explica o caminho à mão (backup → apagar conta → conta nova → importar), que não leva notas para mim, lembretes nem escolhas do aparelho.

*(Remover esta secção após a Teresa decidir/concluir).*

---

## 🛡️ REGRAS INVIOLÁVEIS DE DESENVOLVIMENTO & QA

### 1. Manipulação de Datas e Fusos Horários
* **USAR SEMPRE `getTodayKey()`** de `utils/helpers`.
* **NUNCA usar `new Date().toISOString()`** para agrupar ou filtrar eventos por dia (retorna UTC e quebra metas/alertas na viragem da meia-noite).

### 2. Checklist Obrigatória Antes de Cada Commit
* [ ] **Subir versão** no `package.json` (`__APP_VERSION__`) e alinhar o `README.md` (mudança pequena = patch/minor; grande = major). A versão REFLETE as alterações, não é escolha de marca.
* [ ] Executar `npm run build` sem erros.
* [ ] Garantir ausência de erros de TDZ na consola ("*Cannot access X before initialization*").
* [ ] Confirmar o contador de dias de utilização.
* [ ] Testar login por PIN com recarregamento completo de página.
* [ ] Listar explicitamente no commit o que foi verificado.

### 3. Integridade de Refactors e Campos
* **Performance / Lazy-loading:** Testar se o arranque e o contador de dias mantêm integridade.
* **Autenticação / PIN:** Validar sempre o fluxo de login em *refresh* real (nunca assumir que reinstalar PWA resolve).
* **Remoção de Campos:** Ao remover campos (ex: `lastBefore00`), garantir e declarar que os registos históricos continuam a contabilizar nas Análises.

---

## ⛔ DECISÕES & LINHAS VERMELHAS (O que NUNCA fazer)

* **Sem Cultura de 12 Passos:** Proibido reintroduzir modelos baseados em abstinência/12 passos (ex: o HALT foi removido do Urge Surfing a pedido explícito).
* **A Direção é da Utilizadora, Não da App (regra do elogio):** A app NUNCA decide sozinha que uma direção de consumo é boa. Elogio, cor (verde/vermelho), emoji de alarme (🚨/⚠️/✅) e frases de incentivo ("Continua assim!", "Progresso!") só existem para uma meta que a pessoa definiu.
  * **Sem meta → só descrição.** O número mostra-se sempre; o juízo é que não. *Gate no elogio, nunca nos dados.*
  * **Meta de reduzir ou manter → pode reconhecer-se o progresso**, porque é a escolha dela.
  * **Meta de aumentar → só descritivo, nunca celebração.** Não julgar ≠ encorajar: uma app não empurra ninguém para usar mais. O neutro está sempre disponível.
  * Isto vale para bem-estar (sono, humor, autocuidado) de forma mais solta — aí o elogio é sobre cuidar de si, não sobre a direção do consumo.
  * *Aplicado em v6.50.0. Tipos de meta existentes: `reduce_frequency`, `reduce_quantity`, `keep_frequency`, `keep_quantity`, `increase_interval`, `first_not_before`, `limit_last`, `sleep_hours`, `bedtime_before`. Desde a v8.1.0 **"manter" existe** (`keep_frequency`, `keep_quantity`: "por volta de X ± Y", campos `target` + `tolerance`; dentro de [X−Y, X+Y] cumpre; **abaixo do intervalo nunca é falhar** — cinzento, sem aviso nem frase que empurre para consumir mais; acima = amarelo/laranja; no "Mudou?" sem veredicto de direção). Usar `keepGoalZone`/`meetsGoal(type, v, target, tolerance)` de `utils/helpers`. Não existe "aumentar" — se for criado, a regra acima já decide o comportamento.*
  * *"Uma pausa antes" (antigo "Surfar o impulso"; código ainda `urge*`/`UrgeSurfing*`) é escolhido **meta a meta** (campo `offerUrge`, desligado nas metas novas; metas antigas sem o campo = ligadas). Usar `goalOffersUrge(goal, interruptorGeral)`. Só abre se pelo menos uma das metas ultrapassadas o pedir; o interruptor `nep_urge_exercise` das Definições é o geral.*
* **«Quase» e «mais perto» (v9.17.0):** «quase» (campo `nearMargin` da meta; sem o campo = sugestão, 0 = desligado) **nunca soma aos cumpridos** e não existe nas metas de manter. «Mais perto da tua meta» só aparece com meta definida, no sentido dela, e se a diferença se distinguir do acaso (`utils/goalProximity.js` + `blockPermutation` em `stats.js`); quem se afastou vê os números e mais nada. Compara com o princípio da meta, nunca com a semana passada: estabilizar não apaga o caminho feito.
* **A App Tem de Poder Dizer "Não Sei":** A app pode dizer *"isto não se distingue do acaso"*, e **tem de o poder dizer antes de poder dizer o contrário**. Uma ferramenta que só sabe afirmar é uma ferramenta que só sabe convencer.
  * Nenhum número apresentado como certeza sem a incerteza ao lado (ex.: o "75% probabilidade" fixo no texto, removido na v6.51.0).
  * Ao contar por permutação, usar sempre `(b+1)/(m+1)`: com 5000 baralhações e zero acertos diz-se **"menos de 1 em 5000"**, nunca "zero".
  * *Plano completo em `PLANO-ESTATISTICA.md` (ecrã → n mínimo → p por permutação → parcial com Freedman–Lane).*

* **Estatística partilhada:** usar `src/utils/stats.js` (Spearman + p por deslocamento circular para ligar DUAS séries de dias; **para «mudou com o tempo?» usar sempre `blockPermutation` (antes/agora) ou `trendPermutation` (a subir/descer)**, nunca o deslocamento, que aí é cego, nem baralhar dias soltos, que aí é crédulo (v9.17.1); `diffPermutation` para dois grupos de registos; `compareLabelsByDay` para emoções/gatilhos vs consumos — compara só com dias com um número parecido de etiquetas, senão todas as emoções "vão com mais consumos" por registar mais nesses dias). Muitas comparações iguais ao mesmo tempo (emoções, gatilhos): só anunciar ligação se `moreThanChance` disser que sim. Humor depois de consumir e «antes de dias com mais consumos»: só por `src/utils/aroundUse.js` (tempo desde o último consumo, dentro do mesmo dia, hora descontada; calibrado: ~5% de falsos alarmes); não voltar à curva de −2h a +4h, que não serve a quem consome de 2 em 2 horas. Não repor perguntas de aritmética (sono → consumos do mesmo dia, intervalo → total). Não reinventar noutro sítio. Os testes da **Reflexão Geral** vivem todos em `src/utils/synthesis.js` (o texto de cima conta-os no total de perguntas); os blocos de pormenor do `AnalysesCoachTab` só descrevem. "Dia acima da meta" = mais do que a meta (não meta + 2). Não juntar testes que medem o mesmo que outro já lá (ex.: "dia acima da meta → seguinte" saiu por repetir o consumos de um dia → seguinte).
* **Desenho dos Padrões e Análises (v9.18.0):** conclusão → desenho → etiqueta «diferença clara / sem diferença clara» → contas na seta. Peças em `src/components/ui/Visuals.jsx`. Nunca dois eixos no mesmo gráfico. Azul/laranja só para dentro/acima de uma meta ou para respostas da própria pessoa.
* **Nunca Ordenar Correlações por Força:** A tab das Correlações mostra os blocos por ordem FIXA no código, nunca por `|r|`. **Não mexer.** Ordenar pelas mais fortes é o tipo de melhoria que se propõe de boa-fé e que embute o problema das comparações múltiplas na própria interface: com 31 correlações no ecrã, a maior é quase sempre ruído, e quem lê lê-a como se fosse a única. Nenhum p-value salva uma interface que já escolheu a resposta.
* **Regra Testável do "Não Sei":** Nenhum número vai para o ecrã se o código que o pôs lá **não pudesse ter decidido não o pôr**. Todo o caminho que mostra um valor tem de ter um ramo onde recusa mostrá-lo (dados insuficientes, sem meta, sem medição fiável). Verifica-se a ler o código — ao contrário do slogan, que não se testa.

* **Medição de mg Sem Estimativas Inventadas:** NUNCA inventar ou estimar doses em mg para dias sem pesagem. O sistema usa apenas dias com medição real (`measured`).
* **Segurança do PIN & Disfarce:** O PIN NUNCA é guardado em texto claro. O modo "nunca bloquear" foi retirado (v9.12.0) por isso mesmo: não o trazer de volta. Frase-passe: a Teresa decidiu que não. Textos de ajuda ou email de recuperação NUNCA devem aparecer dentro do ecrã do modo disfarce (Calculadora).
* **Privacidade / Research:** NUNCA enviar texto livre nem análise de sentimento para o modo de investigação/research — apenas dados quantitativos e agregados anónimos (na verdade pseudónimos: as semanas da mesma pessoa ficam ligadas). A **intenção / "como" / "correu como querias"** (campos `intentions`, `how`, `evaluation` nos consumos) **nunca** entram no research. Perguntas de investigação em `PLANO-INVESTIGACAO.md`.
* **Mudar o PIN não existe, de propósito:** o `changePin` do `AuthContext` só re-cifra o que está no aparelho; a nuvem ficava cifrada com o PIN antigo e o outro aparelho deixava de ler. Não lhe pôr botão sem fazer primeiro o `PLANO-CHAVE.md` (chave própria do cofre). **Apagar conta** (`utils/deleteAccount.js`, v9.15.0): a ordem é password → nuvem → conta → aparelho; os resumos de investigação não se apagam (as regras negam e não estão ligados à conta) e o ecrã tem de continuar a dizê-lo.
* **Notas para mim / preço:** o texto das notas NUNCA vai na notificação nem para a nuvem; fica cifrado com a chave em `nep_self_notes` (`utils/selfNotes.js`) e só aparece depois do PIN. Por defeito a nota só aparece ao abrir a app (nada vai para a nuvem); só se a pessoa escolher «também com a app fechada» é que id + hora vão para `pushPrefs` (`cloudReminders`). «Depois de registar» decide-se só no telemóvel, só se o registo for feito até 30 min depois do consumo, e aparece 5,5 s depois do registo guardado (nunca à frente dele). **Nunca localização** nos lembretes. O preço por grama vive na substância (`prices: [{from, perGram, cur}]`, `utils/price.js`), é opcional e nunca entra no research.
* **Sincronização nunca carimba nem força:** nunca dar a registos a hora de agora para "forçar" o envio nem escrever na nuvem às cegas por cima de uma versão mais recente — um aparelho parado há meses apaga assim o trabalho do outro (aconteceu a 8-12-2026). Juntar sempre pela data real de cada registo (`resolveRemote` em `syncService.js`); apagar apaga. Para saber o que IR BUSCAR usa-se `syncedAt` (hora do servidor a que o registo chegou à nuvem), nunca só `lastModified`: o que é feito sem rede sobe mais tarde e perdia-se para o outro aparelho.
* **Trancar nunca apaga registos:** o bloqueio só esquece a chave; os registos ficam cifrados no aparelho. Até à v9.16.1 o `autoLock` apagava-os e contava com a nuvem, mas a sincronização só pede o que mudou: a Teresa ficou com a app vazia (28-12-2026). Quem apagar registos locais (`clearUserDataOnly`) tem de apagar no mesmo passo `lastSyncTimestamp` e `syncCursors`.
* **Registar é UM toque:** nada (intenção, perguntas) pode ficar à frente do registo de um consumo. O "correu como querias?" está desligado por defeito.

---

## 📐 ARQUITETURA & ECOSSISTEMA

* **Stack:** React 19 + Vite + TailwindCSS | Dexie (IndexedDB) | Firebase (Auth/Firestore) | Web Crypto API (AES-256-GCM + PBKDF2) | Recharts/D3 | i18next.
* **Privacidade & E2E:** Dados cifrados no dispositivo antes da sincronização. O Firestore apenas guarda o envelope cifrado (`{ data, iv, lastModified, deleted }`). Sem PIN, os dados na nuvem são irrecuperáveis.
* **Carregamento por Fases (`LocalDataContext`):** FASE 1 (App pronta + metas/ciclos recentes) → FASE 2 (Últimos 7 dias) → FASE 3 (Histórico total).
* **Modos de Dados:** Local | Cloud Encriptada | Cloud + Investigação (A Teresa usa este modo).
* *Mapa completo da estrutura de ficheiros:* Ver `ARQUITETURA.md`.

---

## 🚀 DEPLOY, INFRAESTRUTURA E GOTCHAS

* **Ramo Principal:** `claude/branch-naming-docs-CwjcE` (versão ativa de produção).
* **Build & Host:** Build gera para `/docs`. Workflow `.github/workflows/main.yml` publica em GitHub Pages.
* **⚠️ Publicar = push SÓ para os ramos de produção** (`claude/branch-naming-docs-CwjcE` e `claude/user-experience-design-review-rmp9px`). Fazer push de outro ramo `claude/**` ao mesmo tempo (ex.: o ramo de trabalho da sessão) lança outro deploy que **cancela o de produção** e depois falha (o ambiente do Pages não aceita esse ramo). Se acontecer: disparar o `main.yml` à mão no ramo de produção.
* **⚠️ Instabilidade no GitHub Pages:** O build costuma passar, mas o *publish* pode falhar. Solução: Disparar manualmente o `main.yml` (workflow_dispatch) até ficar verde.
* **⚠️ Firestore Rules (`firestore.rules`):** Alterações no ficheiro no repositório **NÃO têm efeito automático**. É obrigatório publicar manualmente no Firebase Console (Firestore → Regras).
* **⚠️ Segredos do GitHub:** `VITE_FIREBASE_VAPID_KEY` (build) e `FIREBASE_SERVICE_ACCOUNT` (cron de lembretes).

---

## 🔔 SISTEMA DE NOTIFICAÇÕES PUSH (FCM)

* **Arquitetura:** `src/utils/pushNotifications.js` (cliente) + `public/firebase-messaging-sw.js` (Service Worker) + `scripts/send-reminders.mjs` (Carteiro via GitHub Actions cron).
* **Regras do Payload:** Usar **sempre `notification` payload** em vez de data-only (evita que o Android/MIUI mate o SW com a app fechada). O SW **não** deve ter `onBackgroundMessage` para evitar notificações duplicadas.
* **Peças do carteiro:** vivem em `scripts/package.json` + `scripts/package-lock.json`, com versões fechadas (`npm ci`). Nunca voltar a `npm install firebase-admin` no workflow: esse passo antecede o uso da chave de admin e ia buscar sempre a versão mais recente.
* **Janela do Cron:** O cron gratuito do GitHub corre "quando der": medido em 100 voltas (19-11 a 23-12-2026), mediana de 7,6 h entre voltas, máximo 25,5 h. O lembrete sai na primeira volta depois da hora; passada a meia-noite ainda se apanha o de ontem até 120 min depois (`scripts/reminder-day.mjs`). `scripts/despertador.gs` (Google Apps Script, conta da Teresa) acorda o carteiro de 15 em 15 min, se ela o ligar.
* **⚠️ O repositório é PÚBLICO, e os registos das Actions também:** o carteiro só escreve totais. Nunca uid, aparelho, tipo de lembrete, hora marcada nem mensagens de erro em bruto.
* **⚠️ Cron só do ramo default:** A tarefa agendada dos lembretes só corre a partir do ramo predefinido do repo (por isso o default é `claude/branch-naming-docs-CwjcE`). Mudar o default sem querer = lembretes deixam de sair.

---

## 💬 TOM, COMUNICAÇÃO E PERFIL DA UTILIZADORA

* **Utilizadora:** Teresa — não é programadora. Todas as explicações técnicas devem ser feitas em **português simples, direto, sem jargão e com analogias do dia a dia**.
* **Paradigma de Redução de Danos:** Tom puramente **observacional e neutro** ("notámos que..."). **Proibido** tom moralista, paternalista ou focado em abstinência ("estás limpo", "um dia de cada vez"). Nunca assumir que "menos consumo = melhor".
* **Segurança de Dados:** Trata-se de população vulnerável e dados altamente sensíveis; a privacidade sobrepõe-se à conveniência de desenvolvimento.
