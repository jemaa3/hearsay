# Hearsay

**They said it. Is it in writing?**

"You'll get your full deposit back." "Thirty days' notice is fine." People agree to things because of what they were told, then find the paperwork says something else.

Hearsay is a personal agent that listens to the conversation, reads the paperwork, and puts the two side by side. Each promise gets one of four answers: **Matches**, **Contradicts**, **Not in writing** or **Look closer**. You hear the clip, see the exact clause, and get a message to send asking for it in writing.

**Try it:** https://hearsay-cavjq.sprites.app (no account needed for the sample lease)

**Sprites connectors used:** Deepgram, Pinecone, OpenRouter and AgentMail.

Built for Fly.io Hack-mas 2026 with Claude Code.

## How it works

1. **Deepgram** writes down the recording, with a time for every sentence.
2. A language model (through OpenRouter) picks out the promises. Any quote that isn't word for word in the transcript is dropped.
3. **Pinecone** finds the clauses closest to each promise. One Documents API request searches by keyword and by meaning, then fuses the rankings. Short documents are also shown to the model whole, because a missed clause would look like "not in writing".
4. The model proposes an answer and quotes its evidence.
5. **Plain code decides** ([lib/verdict.js](lib/verdict.js)):
   - Evidence that isn't word for word in the clause gets no verdict.
   - A "match" is refused if an amount or length of time you were told isn't in the clause.
   - A missing or odd answer becomes "Look closer", never a pass.
6. **Deepgram** reads the results aloud, for anyone who finds legal text hard to read.

## Why a Sprite

- **No keys on the machine.** Every service is reached through Sprites connectors. The app never sends a credential, and a test checks that.
- **It sleeps.** The Sprite wakes when someone opens the page.

## Privacy and limits

- Anyone can try the made-up sample lease. Sign up with an email and password to check your own paperwork.
- Accounts and paperwork are kept on the Sprite's own disk. Passwords are stored only as salted scrypt hashes. Each account can open only its own files, and removing a file also removes its search copy from Pinecone.
- Every account's email is confirmed with a 6-digit code sent through **AgentMail**, and the same kind of code resets a password. Codes last 20 minutes, allow 5 tries, and only work in the browser that asked for them. The pages never reveal who has an account.
- Hearsay doesn't store recordings. They pass through Deepgram. Promises and clauses go to the language model, and free models may keep or train on what they receive, so don't use a free model for private documents.
- Nothing is ever sent for you. You copy the message and send it yourself.
- Checks are capped each day, for visitors and for each account, to protect the provider credits.
- It reads PDFs with real text, not scans. In long documents it only checks the closest clauses, so it can miss one. It compares words and doesn't give legal advice.
- Ask before you record someone. The rules differ by place.

The sample call is acted by computer voices, and the lease is fictional. The page says whether its example was prepared by hand or came from a live run.

## Run it

```
npm test
npm start
```

There is nothing to install. The tests use a stand-in for the Sprites gateway. To put it on a Sprite, see [SETUP.md](SETUP.md).
