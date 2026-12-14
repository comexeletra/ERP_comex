# Tarefa: indicador "Status Rupture" no End to End

## Objetivo

Levar para o End to End o quadro "Card Rupture" do Power BI: por situação do prazo total,
quantas POs e quantos itens existem, quantos já embarcaram, quantos não embarcaram e quantos
são Não MTS. O gráfico Prazo total passa a usar a mesma regra de "No limite".

## Abordagens

1. **A API calcula junto com os outros gráficos (escolhida).** O resumo de
   `GET /api/v1/purchase-order-lines/e2e-stages` ganha o bloco novo, com os mesmos filtros e
   sem outra requisição.
2. **A tela calcula.** Descartada: ela só tem as 50 linhas da página da tabela.
3. **Rota própria.** Descartada: seria mais um cálculo pesado na fila da API, sobre as mesmas
   linhas.

Visual: entre uma tabela com colunas (A) e blocos de texto como no Power BI (B), foi escolhido
o **B**.

## Requisitos

### Regra da situação do prazo (vale para o quadro, o donut e o filtro da tabela)

| Situação | Atraso total (dias) |
|---|---|
| Atrasado | maior que 0 |
| No limite | de -10 a 0 |
| No prazo | menor que -10 |
| Sem informação | sem atraso total calculado |

Hoje "No limite" é só atraso 0. A exportação do End to End usa a mesma função, então o filtro
por situação muda nela também.

### Números de cada bloco (fórmulas do Power BI)

- **PO:** POs distintas. **Itens:** soma da quantidade das linhas.
- **Embarcado:** linhas com status AGUARDANDO CHEGADA, com o percentual das POs e dos itens do
  bloco.
- **Não embarcado:** linhas com status AGUARDANDO PRODUÇÃO ou AGUARDANDO EMBARQUE. A linha só
  aparece quando há PO nessa condição.
- **Não MTS:** linhas cujo tipo de demanda não é MTS, incluindo as sem tipo.
- DESEMBARAÇO e ENTREGUE entram em PO e Itens, mas não em Embarcado nem em Não embarcado.
- Linhas canceladas não entram, como nos outros gráficos.
- **Total:** as mesmas contas sobre todas as situações. Uma PO em duas situações conta em cada
  bloco e uma vez no Total.

### Tela

Cartão de largura inteira abaixo dos três gráficos, com os blocos lado a lado (empilhados em
tela estreita):

```
STATUS RUPTURE
● Atrasado (atraso > 0)      ● No limite (-10 a 0)     ● No prazo (< -10)     Total
PO: 9 | Itens: 47.687.566    ...                       ...                    ...
Embarcado: 8 PO (88,89%) | 47.637.566 itens (99,90%)
Não embarcado: 1 PO | 50.000 itens
Não MTS: 7 PO | 29.402.060 itens
```

- Os três blocos aparecem sempre, mesmo zerados. "Sem informação" só aparece quando há linhas.
- Quantidades por extenso, sem casas decimais; percentuais com duas casas.
- Clicar num bloco filtra o restante pela situação, como no donut (Ctrl+clique soma ou tira);
  o Total não é clicável. O quadro ignora o próprio filtro de situação, como o donut.
- O título é "Status Rupture" nos três idiomas; os demais textos são traduzidos. O guia de primeiros passos passa a citar o quadro.
- A contagem de "gráficos ocultos" do painel recolhido passa de 3 para 4.

## Restrições

- Web e API mudam; a API de HML na VPS precisa da versão nova. Com a API antiga, a tela
  apenas não mostra o quadro.
- Sem migration e sem mudança no banco.
- Cores e escalas pelos tokens; dicas pelo `Tooltip`.

## Critérios de aceite

1. Atraso de 1, 0, -10, -11 e sem valor caem em Atrasado, No limite, No limite, No prazo e Sem
   informação. O teste atual que espera "No prazo" para -1 muda junto, porque a regra mudou.
2. Para um conjunto de linhas de teste, cada número de cada bloco e do Total confere, incluindo
   PO presente em duas situações, linha em desembaraço, sem tipo de demanda e cancelada.
3. O quadro segue os filtros da tela e o clique num bloco filtra a tabela e os demais gráficos.
4. `test`, lint, type-check e build passam na API e na web.
5. No HML, a rota devolve o bloco novo e os Itens do Total batem com os do gráfico Prazo total.

## Fora do escopo

- O gráfico de faixa de atraso não muda. Nele, "No prazo" continua sendo atraso 0, diferente
  do "No prazo" do donut e do quadro.
- Prints do guia de primeiros passos (já pendentes desde a mudança do End to End para
  Indicadores).
- Exportação do quadro para Excel.
- Produção.

## Plano

Detalhado depois da aprovação deste documento: regra na API, resumo na API, cartão na web,
textos, verificação e publicação no HML.
