# Arquitetura e Mapeamento do Projeto (nep-app)

> Documento de referência para localização de componentes, contextos, serviços e utilitários.

---

## Estrutura de Pastas e Componentes

### Topo (`src/`)
* `src/main.jsx` — Entry point; monta a árvore normal ou a árvore de demo (isolada). Injeta `__APP_VERSION__`. `checkForUpdates()` limpa caches ao mudar a versão.
* `src/App.jsx` — Componente raiz (~1300 linhas): navegação, modais, atalhos PWA (`?action=`), gate do modo disfarce.
* `src/i18n.js` — Configuração i18next.
* `vite.config.js` — Build para `/docs`, PWA (workbox), injeção de versão + VAPID, `manualChunks`.

### Vistas principais (`src/views/`)
* `HomeViewRefactored.jsx` — Ecrã Início (registos rápidos, alertas de metas, modal de repensar consumo).
* `PatternsView.jsx` — Ecrã Padrões (~2500 linhas, god component — mexer com cuidado). Separadores Resumo · Quando · Quanto · Mudou?: as funções `painel`/`quando`/`quanto`/`mudou` devolvem blocos e o fim do ficheiro diz que separador mostra o quê.
* `AnalysesView.jsx` — Ecrã Análises (monta apenas a sub-tab ativa em `src/views/analyses/`: `Correlacoes`, `Coach`, `Estado`, `Impacto`).
* `HistoryView.jsx` — Ecrã Histórico (paginado + memoizado). Inclui gestão de pesagens.
* `SettingsView.jsx` — Definições (Notificações, Dados, Segurança/Disfarce, Conta, Legal).

### Contextos (`src/contexts/`)
* `AuthContext.jsx` — PIN, autenticação, `changePin` (atómico), auto-lock, salt.
* `DataContext.jsx` — Singleton Firebase, operantes CRUD com push debounced (`schedulePush`).
* `LocalDataContext.jsx` — Carregamento em FASES (FASE 1: Metas e ciclos recentes).
* `MetricsContext.jsx` — Métricas derivadas, rollup por dia e `dailySummary` persistidos.
* `UIContext.jsx` / `DemoDataContext.jsx` — Estado de UI e dados simulados para demo.

### Serviços, Base de Dados e Utilitários (`src/services/`, `src/db/`, `src/utils/`)
* `src/services/syncService.js` — Push/pull encriptado com Firestore.
* `src/services/exportService.js` — Backup e reimportação em JSON.
* `src/db/localDB.js` — BD Dexie/IndexedDB (`NEPDatabase`).
* `src/utils/encryption.js` & `dexieEncryption.js` — Criptografia AES-256-GCM + PBKDF2 (100k iterações) por item.
* `src/utils/helpers.js` — Gestão de datas locais (`getTodayKey`, `safeToISODate`).
* `src/utils/stats.js` — Os testes estatísticos partilhados. `src/utils/aroundUse.js` — humor pelo tempo desde o último consumo e o que vem antes dos dias com mais consumos (Impacto e Reflexão Geral). `src/utils/sameText.js` — junta, só para contar, sintomas e exercício escritos de maneiras diferentes.
* `src/components/ui/Visuals.jsx` — As peças dos gráficos (barras, régua das metas, relógio, anéis, etiqueta da diferença).
* `src/utils/mgDerivation.js` — Algoritmo de distribuição de mg medidas entre ciclos de pesagem.
* `src/utils/deleteAccount.js` — Apagar a conta e os dados (password → nuvem → conta → aparelho). Os resumos de investigação não se apagam. Botão em Definições → Conta.
* `src/utils/urgeLog.js` — Registo local de eventos do "Surfar o Impulso".
* `src/utils/substances.js` + `src/hooks/useSubstances.js` + `src/components/SubstancePicker.jsx` — Lista de substâncias de cada pessoa (coleção cifrada `substances`, sincronizada) e escolha do que foi em cada consumo (`consumption.substances: [{ name, amount }]`). Só a principal conta nas contas; a principal guarda datas (`principalSince` + `principalHistory`), por isso mudá-la não reescreve o passado (`countedConsumptions` usa a principal do dia de cada registo). Nunca entra no modo de investigação.
