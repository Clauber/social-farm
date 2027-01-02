# Sessões no Android

O painel, a fila e as regras são os mesmos do [guia de sessões](iphone.md). Esta página traz só o que muda.

> O suporte ao Android foi testado em um emulador, sem contas do TikTok ou do Instagram. No seu aparelho, comece com uma conta e **Tempo fixo** de 3 minutos.

## Preparar

1. Em **Configurações → Sobre o telefone**, toque 7 vezes em **Número da versão**. Em alguns aparelhos, o item fica em **Informações do software**.
2. Em **Opções do desenvolvedor**, ative a **Depuração USB**. Em aparelhos Xiaomi, ative também **Depuração USB (configurações de segurança)**, que libera os toques.
3. Conecte o cabo, desbloqueie a tela e toque em **Permitir**.
4. Rode `pnpm configurar android` até aparecer **Tudo pronto**.
5. No painel, abra **Aparelhos**, clique em **Adicionar** e marque as contas que rodam nele.

Deixe o Android e os apps em português do Brasil. A ponte reconhece os botões pelo nome.

## O que muda na sessão

- **Teclado**: durante a sessão, o Android usa um teclado auxiliar que aceita acentos. No fim da fila, o seu volta. Se a fila for encerrada à força e ele não voltar, escolha o seu em **Configurações → Sistema → Teclado**.
- **Permissões**: se o app pedir acesso a contatos, câmera ou localização, a sessão recusa.
- **Conta**: a sessão não troca de conta depois que o relógio começa. Deixe a conta certa aberta no app quando houver mais de uma.
- **Confirmação do perfil**: no TikTok, a ponte procura o botão **Editar** e o @ acima dos contadores. Sem isso, o relógio não começa e a sessão não entra no histórico.

## Se não funcionar

| O que aparece | O que fazer |
| --- | --- |
| O aparelho não está em **Aparelhos** | Troque o cabo por um que transmita dados, desbloqueie a tela e clique em **Procurar aparelhos** |
| Permita a depuração USB na tela do Android | Desbloqueie e toque em **Permitir**. Se o pedido não aparecer, desligue e ligue a Depuração USB |
| Desbloqueie a tela do Android | Desbloqueie e aumente o tempo de tela ligada |
| A tela não confirmou o perfil | Confira o idioma do app e a conta aberta. Se estiver tudo certo, veja o **Log do agente** |

Para ver o que a ponte enxerga, pare a fila e rode os comandos abaixo com o número mostrado por `adb devices`.

```bash
node scripts/android.mjs --serial SERIAL read
node scripts/android.mjs --serial SERIAL close
```

## Publicação no Instagram

A publicação ao vivo roda só no publicador, um processo separado do painel, e começa desligada. Para ligar, abra o publicador com `SOCIAL_FARM_LIVE_PUBLISH=1 pnpm publisher`. O aviso da tela **Revisão** mostra o que o publicador aberto anunciou. A variável no painel não liga nada. Sem publicador aberto, a tela mostra a publicação desligada.

- O publicador segue a ordem de aprovação. Um item cuja conta não tem Android aparece com **Não publica sem o Android da conta** e não segura os outros.
- Se o publicador parar no meio de uma tentativa, ele a encerra quando voltar e o aparelho estiver livre. Interrompida antes de **Compartilhar**, ela vira falha. Depois de **Compartilhar**, pede conferência no Instagram.
- Comentários e respostas nunca saem pelo celular. O dono copia o texto e marca como postado.
- A API de agentes (`/api/agent/editorial/*`) começa fechada e responde 403. Ela só abre para o MCP do agentes-deploy, que confere a declaração assinada pelo agentes.chat e assina cada pedido com a própria chave Ed25519. O painel guarda só a chave pública, então nada que rode ao lado dele consegue assinar.
  - O painel confere a assinatura, o `iss`, o `aud` e o `org` do agentes.chat, o agente, a operação, o hash do corpo e a validade, e aceita cada declaração uma vez. O `aud` é o host do MCP, e uma declaração que termina antes de começar é recusada. O agente, as personas e as contas vêm da configuração, nunca do corpo.
  - Cada escopo lista `tools`, `personaIds` e `accountIds`. O agente só vê e usa as contas do Instagram da persona que estão em `accountIds`. Se nenhuma delas for da persona, toda operação responde não encontrado, inclusive o upload. Rascunho sem conta, como um comentário manual criado no painel, fica só com o dono. O agente não cria, não lista nem edita um. Os exemplos de voz que ele recebe são os que o dono escreveu para a persona e os aprendidos em rascunhos aprovados dessas contas.
  - Abrem só `list`, `get`, `create`, `update`, `submit`, `withdraw`, `voice` e `upload`, cada uma se a ferramenta do MCP estiver no escopo do agente. Aprovar, rejeitar, recolocar na fila, resolver, publicar, capturar, o celular, credenciais e ambiente não têm rota de agente.
  - Configuração, a mesma do MCP: `SOCIAL_FARM_EDITORIAL_KEY_FILE` (arquivo com a chave pública), `SOCIAL_FARM_MCP_ISSUER`, `SOCIAL_FARM_MCP_HOST`, `SOCIAL_FARM_MCP_ORGANIZATION`, `SOCIAL_FARM_MCP_AGENTS` e `SOCIAL_FARM_MCP_SCOPES`. Sem a chave, a API fica fechada. Com qualquer valor inválido, inclusive a chave privada no lugar da pública, ela também fica fechada e o painel diz o motivo no terminal.
