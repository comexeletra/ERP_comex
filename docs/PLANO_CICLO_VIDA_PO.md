# Plano de implementação — Ciclo de vida da PO

| Item | Valor |
|---|---|
| Data | 2026-10-21 |
| Branch de trabalho | `homologacao` |
| Ambiente de validação | HML (VPS `import-erp-hml-api` + banco `erp_po_totvs_hml`) e Preview Vercel |
| Status | **Aguardando autorização para execução** |

## Sumário

1. [Resumo](#1-resumo)
2. [Diagnóstico](#2-diagnóstico)
3. [Decisões de negócio](#3-decisões-de-negócio)
4. [Ciclo 1 — Restabelecer as ações existentes](#4-ciclo-1--restabelecer-as-ações-existentes)
5. [Ciclo 2 — Reativar e restaurar](#5-ciclo-2--reativar-e-restaurar)
6. [Promoção para produção](#6-promoção-para-produção)
7. [Arquivos afetados](#7-arquivos-afetados)
8. [Riscos e cuidados](#8-riscos-e-cuidados)

---

## 1. Resumo

| | Problema | Solução | Ciclo |
|---|---|---|---|
| 1 | A tela mostra "Ciclo da PO" sem botões e marca a PO como excluída | Atualizar a API HML na VPS para a versão com o ciclo de vida | 1 — Fase A |
| 2 | A tela interpreta a falta de `lifecycleStatus` como "excluída" | Detectar API sem suporte e exibir aviso correto | 1 — Fase B |
| 3 | PO cancelada não pode ser reativada | Nova transição `CANCELLED → ACTIVE` (Master/Administrador) | 2 |
| 4 | PO excluída some da lista e não pode ser restaurada | Nova transição `DELETED → ACTIVE` + filtro na lista | 2 |

---

## 2. Diagnóstico

### 2.1 Sintoma

No Preview de homologação, o bloco **Ciclo da PO** exibe apenas o campo "Motivo da ação", sem
botões, e a PO aparece como "excluída da carteira ativa". Não é possível encerrar, cancelar,
excluir nem reabrir.

### 2.2 Causa principal — API HML desatualizada

| Componente | Versão | Possui ciclo de vida? |
|---|---|---|
| Código (`homologacao`) | `5165ca7` (contém `b3a4dad`, 2026-10-20 21:09) | Sim |
| Banco `erp_po_totvs_hml` | M063 aplicada | Sim |
| Web (Preview Vercel) | `homologacao` | Sim |
| **API HML na VPS** | **`hml-release-94699c5`** (2026-10-20 19:43) | **Não** |

No build em execução:

- não existem `POST /api/v1/purchase-orders/:id/cancel`, `/close` e `/reopen`;
- `GET /api/v1/purchase-orders/:id/operational` não devolve `lifecycleStatus`.

Efeito em `apps/web/components/OperationalPoPanel.tsx`:

- o aviso cai no texto padrão "PO excluída" (o status não é `ACTIVE`, `CLOSED` nem `CANCELLED`);
- o bloco de ações é exibido (o status não é `DELETED`), mas nenhuma condição de botão é atendida.

### 2.3 Lacunas funcionais do desenho atual

- `CANCELLED` e `DELETED` são estados terminais na trigger
  `procurement.check_purchase_order_lifecycle_transition` (M063).
- PO excluída é filtrada da lista (`lifecycle_status <> 'DELETED'` em
  `apps/api/src/purchase-orders.ts`) e não há como consultá-la nem restaurá-la.
- O tipo da lista em `apps/web/app/page.tsx` não contempla `DELETED`.

### 2.4 Pendência de verificação

O estado real da PO no banco HML (`lifecycle_status` e alocações ativas) **ainda não foi lido**.
Deve ser conferido no início da Fase A.

---

## 3. Decisões de negócio

| Tema | Decisão |
|---|---|
| PO cancelada | Pode ser reativada → volta a **Ativa** |
| PO excluída | Pode ser restaurada → volta **sempre como Ativa** |
| Permissão para reativar/restaurar | Somente **Master** e **Administrador** |
| Ordem de execução | **Ciclo 1:** Fases A + B · **Ciclo 2:** Fase C |

### 3.1 Máquina de estados

| De \ Para | ACTIVE | CLOSED | CANCELLED | DELETED |
|---|---|---|---|---|
| **ACTIVE** | — | Encerrar | Cancelar ¹ | Excluir ¹ |
| **CLOSED** | Reabrir | — | ✗ | Excluir ¹ |
| **CANCELLED** | **Reativar ²** *(novo)* | ✗ | — | Excluir ¹ |
| **DELETED** | **Restaurar ²** *(novo)* | ✗ | ✗ | — |

¹ Bloqueado enquanto houver alocações ativas com IPs.
² Somente Master/Administrador.

Todas as transições exigem motivo (mínimo de 3 caracteres), versão atual do registro
(`X-Record-Version`), auditoria e outbox.

---

## 4. Ciclo 1 — Restabelecer as ações existentes

### Fase A — Atualizar a API HML na VPS

**Pré-verificação (somente leitura)**

- [ ] Confirmar a conexão: `current_database() = erp_po_totvs_hml` e papel da API HML.
- [ ] Conferir o ledger de migrations em 63/63.
- [ ] Ler `lifecycle_status` e alocações ativas da PO afetada.

**Deploy**

- [ ] Gerar backup do build atual (`hml-release-94699c5`).
- [ ] Compilar e instalar `hml-release-<sha>` a partir da ponta de `homologacao`.
- [ ] Trocar o `ExecStart` do `import-erp-hml-api` e reiniciar o serviço.
- [ ] Plano de rollback: restaurar o `ExecStart` anterior e reiniciar.

**Validação**

- [ ] Health `200`.
- [ ] `GET /purchase-orders/:id/operational` devolve `lifecycleStatus`.
- [ ] Rotas `/close`, `/reopen`, `/cancel` e `DELETE` registradas.
- [ ] Transições exercitadas **somente em uma PO de teste** criada no HML e tratada ao final.

> Não alterar variáveis da Vercel nem configurações da VPS além da troca do build.

### Fase B — Interface resiliente a API desatualizada

**Implementação**

- [ ] `apps/web/lib/api.ts`: criar `hasPoLifecycleSupport()`, no padrão de `hasIpLifecycleSupport`.
- [ ] `OperationalPoPanel.tsx` sem suporte: exibir "Ciclo da PO indisponível nesta versão da API",
      sem o aviso de excluída e sem o bloco de ações.
- [ ] Exibir "Motivo da ação" somente quando houver ao menos uma ação disponível.
- [ ] Corrigir o layout do rótulo com a área de texto (hoje lado a lado).

**Testes**

- [ ] `apps/web/test/api-compat.test.mjs`: casos para `hasPoLifecycleSupport`.
- [ ] Verificação das condições de exibição por status (`ACTIVE`, `CLOSED`, `CANCELLED`,
      `DELETED`, ausente).

### Publicação do Ciclo 1

- [ ] Commits pequenos na `homologacao`; `git push production homologacao`.
- [ ] Deployment Preview: branch, commit e status `Ready` confirmados.
- [ ] Validação em `https://erp-comex-git-homologacao-eletra-comex.vercel.app`.
- [ ] Validação do usuário.

### Critérios de aceite do Ciclo 1

- PO ativa exibe **Encerrar**, **Cancelar** e **Excluir da carteira**.
- PO encerrada exibe **Reabrir** e **Excluir da carteira**.
- PO cancelada exibe **Excluir da carteira**.
- Com API sem suporte, a tela informa a indisponibilidade e não marca a PO como excluída.

---

## 5. Ciclo 2 — Reativar e restaurar

### C1. Migration M064 (somente HML)

**Conteúdo**

- [ ] Atualizar `procurement.check_purchase_order_lifecycle_transition` para permitir
      `CANCELLED → ACTIVE` e `DELETED → ACTIVE`.
- [ ] Na volta para `ACTIVE`, limpar `lifecycle_changed_at`, `lifecycle_changed_by` e
      `lifecycle_reason`, respeitando a constraint `purchase_order_lifecycle_metadata`.
- [ ] Sem coluna nova: o estado anterior fica registrado na auditoria.

**Aplicação**

- [ ] Backup verificável do HML.
- [ ] Restauração e teste em cópia descartável.
- [ ] Aplicação no HML; conferência de ledger (64/64) e contagens.
- [ ] **Não** aplicar em produção neste ciclo.

### C2. API

| Rota | Transição | Permissão | Auditoria |
|---|---|---|---|
| `POST /api/v1/purchase-orders/:id/reactivate` | `CANCELLED → ACTIVE` | Master, Administrador | `REACTIVATE` |
| `POST /api/v1/purchase-orders/:id/restore` | `DELETED → ACTIVE` | Master, Administrador | `RESTORE` |

- [ ] Ambas exigem motivo (schema `purchaseOrderLifecycleReason`) e `X-Record-Version`.
- [ ] Demais papéis recebem `403`.
- [ ] Execução em transação com `audit.audit_log` e `audit.outbox_message`.
- [ ] O motivo fica na auditoria (a constraint exige metadados nulos em `ACTIVE`).
- [ ] `GET /api/v1/purchase-orders`: filtro `lifecycle=active|cancelled|closed|deleted|all`.
      Sem o parâmetro, mantém o comportamento atual (oculta `DELETED`).

### C3. Web

- [ ] Lista (`apps/web/app/page.tsx`): filtro por status, rótulo "Excluída", tipo incluindo `DELETED`.
- [ ] Painel da PO: botões **Reativar PO** (cancelada) e **Restaurar PO** (excluída),
      visíveis apenas para Master/Administrador.
- [ ] Bloco "Ciclo da PO" exibido também para PO excluída.

### C4. Testes

| Arquivo | Cobertura |
|---|---|
| `apps/api/test/purchase-order-lifecycle.test.mjs` | Reativar, restaurar, transições inválidas, `403`, conflito de versão, motivo obrigatório, auditoria e outbox |
| `apps/api/test/invoice-migrations.test.mjs` (padrão) | Conteúdo da M064 |
| `apps/api/test/web-route-contract.test.mjs` | Contrato web ↔ API das rotas novas |
| Integração no HML | Dados de teste com limpeza/rollback controlados |

### Publicação do Ciclo 2

- [ ] M064 no HML (procedimento de C1).
- [ ] Deploy da API na VPS HML; rotas novas respondendo conforme esperado.
- [ ] Push da `homologacao`, Preview `Ready`, validação no domínio estável.
- [ ] Validação do usuário.

### Critérios de aceite do Ciclo 2

- Master/Administrador reativa PO cancelada e restaura PO excluída; ambas voltam como Ativa.
- Demais papéis não veem os botões e recebem `403` na API.
- PO excluída pode ser localizada na lista pelo filtro de status.
- Cada transição gera registro de auditoria e mensagem na outbox.

---

## 6. Promoção para produção

- [ ] Conferir no banco de produção se M063 e M064 estão aplicadas (hoje constam apenas no HML).
- [ ] Aplicação em produção somente com release próprio e backup verificável.
- [ ] Abrir PR `homologacao → main` somente após aprovação do usuário.
- [ ] Após a promoção, atualizar `homologacao` com `main`.

---

## 7. Arquivos afetados

| Arquivo | Ciclo | Alteração |
|---|---|---|
| `apps/web/lib/api.ts` | 1 | `hasPoLifecycleSupport()` |
| `apps/web/components/OperationalPoPanel.tsx` | 1 e 2 | Exibição por suporte/status; botões Reativar/Restaurar |
| `apps/web/test/api-compat.test.mjs` | 1 | Testes de compatibilidade |
| `apps/api/migrations/M064_*.sql` | 2 | Novas transições na trigger |
| `apps/api/src/operations.ts` | 2 | Ações `REACTIVATE` e `RESTORE` |
| `apps/api/src/purchase-orders.ts` | 2 | Filtro `lifecycle` na lista |
| `apps/web/app/page.tsx` | 2 | Filtro, rótulo e tipo `DELETED` |
| `apps/api/test/*.test.mjs` | 2 | Testes de API, migration e contrato |
| `deploy/hostinger/README.md` | 1 e 2 | Registro dos deploys no HML |

---

## 8. Riscos e cuidados

| Risco | Mitigação |
|---|---|
| O deploy da Fase A publica também commits de invoice ainda não instalados na VPS | Validar as telas de invoice no Preview junto com a PO |
| Reativar/restaurar não recompõe vínculos com IPs cancelados antes | Redistribuir manualmente as quantidades aos IPs, se necessário |
| Uso indevido de dados reais em testes | Transições de teste apenas em PO criada para esse fim no HML; nunca dados de produção |
| Falha na troca do build da API | Rollback pelo `ExecStart` anterior, preservado em backup |
