# Social Farming

Painel local para acompanhar personas de UGC e aquecer contas do TikTok e do Instagram.

Roda inteiro no seu Mac, sem deploy e sem cadastro. O desempenho das contas do TikTok vem do perfil público. O aquecimento pode ser registrado à mão ou feito pelo Codex, que navega pelo app em um iPhone conectado ao Mac.

## Começar

Você precisa de um Mac, do [Node.js 24](https://nodejs.org) ou mais novo e do [pnpm](https://pnpm.io/installation).

```bash
git clone https://github.com/gabrielbuzziv/social-farming.git
cd social-farming
pnpm install
pnpm dev
```

Abra <http://127.0.0.1:4477>, crie uma persona e preencha o @ de cada rede. Isso já basta para ver as métricas e registrar aquecimentos à mão.

## Configurar o Codex e o iPhone

Só é preciso para o Codex fazer as sessões no iPhone. Você precisa de:

- uma conta com acesso ao [Codex](https://github.com/openai/codex);
- um iPhone com iOS 27 ou mais novo, em português, com o TikTok e o Instagram instalados e as contas já conectadas.

Conecte o iPhone pelo cabo e rode:

```bash
pnpm configurar
```

O assistente confere cada item e pergunta antes de instalar o que falta:

| Passo | O que ele roda |
| --- | --- |
| Instalar o Codex CLI | `npm install -g @openai/codex` |
| Entrar na sua conta | `codex login` |
| Instalar o [iPhone CLI](https://github.com/HyunSeob/iphone-cli) | o instalador oficial do projeto |
| Preparar o iPhone | `iph setup` |

Se preferir, abra a pasta no Codex e peça: **"Configure este projeto"**. As instruções para ele estão em [AGENTS.md](AGENTS.md).

Depois, no painel, vá em **Aquecimento → Iniciar sessão**, escolha as contas, o tempo e o tema. Comentários só são publicados com a sua aprovação. Veja [como funcionam as sessões](docs/iphone.md).

> [!WARNING]
> TikTok e Instagram podem restringir contas que usam automação. Leia as regras de cada rede e use por sua conta e risco.

## Privacidade

- O painel só aceita conexões deste Mac e não pede nem guarda senhas ou tokens. O login do Codex fica no próprio Codex.
- Personas, métricas, fotos e histórico ficam em `data/`, que o Git ignora. Para fazer backup, feche o painel e copie a pasta.
- Durante uma sessão no iPhone, o Codex envia à OpenAI o perfil da persona, o prompt e as leituras e capturas do app aberto.
- Fora das sessões, o painel acessa o TikTok, para ler os perfis públicos, e o GitHub, para baixar o yt-dlp.

## De onde vêm os números

As métricas de desempenho e a atualização automática são exclusivas do TikTok. O painel lê o perfil público sem login e sem senha, e os vídeos vêm pelo
[yt-dlp](https://github.com/yt-dlp/yt-dlp), que o `pnpm dev` baixa para `bin/` e renova a cada 14 dias.

- As contas de personas ativas são lidas ao abrir o painel, se a última leitura tiver mais de 6 horas.
- A primeira leitura traz até 150 vídeos. As seguintes atualizam os 60 mais recentes.
- Cada dia com leitura guarda uma medição de seguidores e de cada vídeo. Dia sem abrir o painel fica sem medição.
- Contas privadas não podem ser lidas.

## Como cada número é calculado

- **Período**: vídeos postados nos últimos 7, 30 ou 90 dias, com as views que têm hoje.
- **Views por vídeo**: mediana, para um vídeo que viralizou não distorcer o resultado.
- **Engajamento**: curtidas, comentários, compartilhamentos e salvamentos divididos pelas views.
- **Selo azul no vídeo** (ex.: 3×): views em relação à mediana da conta, a partir de 2×.

## Regras do aquecimento

- **Aquecida**: 7 dias diferentes com aquecimento e 100 minutos somados. O botão Regra muda esses números.
- **Esfriou**: mais de 7 dias sem aquecer. No TikTok, as postagens sincronizadas também contam como atividade. A contagem recomeça no aquecimento seguinte.
- **Com aviso**: o app mostrou algum aviso nos últimos 3 dias.
- **Já está aquecida**: marca à mão uma conta que foi aquecida antes de entrar no painel.

O critério é uma referência configurável do painel.

## Mais

- [Sessões no iPhone](docs/iphone.md): etapas, falhas, retomada e registro por script
- [Desenvolvimento](docs/desenvolvimento.md): organização do código, formulários e testes

`pnpm start` gera a versão compilada e abre no mesmo endereço.

## Licença

[MIT](LICENSE)
