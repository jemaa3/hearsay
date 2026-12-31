# Set up Hearsay

You create the accounts and type in the keys. The keys go in the Fly.io dashboard only, never in this folder or in a chat.

## 1. Fly.io
1. Sign up at https://fly.io/app/sign-up?s=hackmas
2. In PowerShell or Command Prompt, install the Fly command line tool:

```powershell
powershell -ExecutionPolicy Bypass -Command "iwr https://fly.io/install.ps1 -useb | iex"
```

3. Close that window, open a new one and sign in:

```powershell
fly auth login
```

4. Find your organization's short name (its slug):

```powershell
fly orgs list
```

## 2. Get four keys
| Service | Where | Notes |
|---|---|---|
| Deepgram | https://console.deepgram.com | Create a project key |
| Pinecone | https://app.pinecone.io | Create an API key. Hearsay makes its own index. |
| AgentMail | https://console.agentmail.to | Create an API key. It sends sign-up and password codes from its own address, so you don't need a domain. |
| OpenRouter | https://openrouter.ai/keys | For the language model. The default model is free. |


## 3. Add the connectors
In the Fly.io dashboard, choose your organization, then **Sprites → Connectors → Add connector**. Add Deepgram, Pinecone, OpenRouter and AgentMail.

For each one, open its access settings, turn off **Allow all sprites**, set the name prefix to `hearsay`, and save. A connector with no policy refuses every Sprite.

## 4. Deploy
From this folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1 -Org YOUR-ORG
```

It should end with each connector you added showing `true`. Run it again whenever the code changes.

## 5. Replace the example with a real run
Look at the answers first:

```powershell
fly sprites exec -o YOUR-ORG -s hearsay --timeout 5m -- sh -lc "node ~/hearsay/scripts/capture-sample.mjs"
```

If they're right, publish them:

```powershell
fly sprites exec -o YOUR-ORG -s hearsay --timeout 5m -- sh -lc "node ~/hearsay/scripts/capture-sample.mjs --save"
```

## 6. Open it to the judges

```powershell
fly sprites config update -o YOUR-ORG hearsay --url-auth public
```

```powershell
fly sprites url -o YOUR-ORG hearsay
```
