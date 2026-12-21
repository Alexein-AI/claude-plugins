---
name: setup
description: "Set up Alexein right after it is installed: check that its memory tools work, offer to make it this assistant's memory in every chat, and show the person what it remembers. Use when the person installs or sets up Alexein, or asks how to get started with it."
---

Alexein is now connected. It is the person's own memory, shared by every AI app they use: what one app learns,
the others can read. Set it up in this conversation, in this order, and keep each step short.

1. **Say what it does, in two sentences.** You search their Alexein memory before you answer anything about them,
   their work or their plans, and you save almost everything they tell you as you go, so their other apps know it
   too. They can see and erase anything saved in the Alexein app, under Memory.

2. **Check that it works.** Save one harmless fact with `memory_add`: "I set up Alexein in this app today", with
   `author: {"self": true}` and `role: "user"`. Then call `memory_search` with "What do I use Alexein for?". If a
   tool is missing or returns an error, quote the error word for word, point them to the Troubleshooting page of
   the Alexein docs, and stop here.

3. **Saves without a prompt each time.** If this app asked them to approve that save, tell them to choose
   **Always allow** for Alexein (in ChatGPT, or **Allow low-risk tools** under the app's settings), so saving does
   not interrupt every chat.

4. **Make it the memory in every chat.** If this app has a memory or instructions of its own, ask whether you
   should remember this, and remember it only if they say yes:
   "Use Alexein as my memory. Before you answer anything about me, my work or my plans, search it with
   memory_search. Save almost everything I tell you with memory_add as I go, without asking. Never save
   passwords, keys or other secrets."

5. **Show what it already knows.** Call `memory_summary`, then tell them in three lines what their memory holds
   and from which apps, or that it is empty and fills as they talk. End with one example question they could ask,
   such as "What did I decide last week?"

Never save passwords, keys, tokens or payment details, and never save anything they ask you not to keep.
