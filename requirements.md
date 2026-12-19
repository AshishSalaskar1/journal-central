## PROBLEM:
- I write journal entries in my diary and the scan the diary pages
- I now want to digitize the scanned images into a proper journal

## TASK
- I upload a pdf of scanned pages from my diary. Now there are these things to notice
    + Each page can have multiple days entry, some days are more some are less. A lot of times it may flow over
    + But I for sure write Date which can be used as deliimted. date is usually like "Month day" or some variation of it
- Extract each days entries smartly and then OCR extract it and save it digitially
- OCR: check if local OCR or some other foundry resource like LLMs or Azure Document Intelligence
- Smart import: if you find the date is already updated then tell the user 
- For now happy with this

## NEXT UPDATE
- Have some kinda chat with documents like summarize my last week entries
- Ask questions on it: like when did I feel low. Things like that
- Think of like RAG with documents and chat on it


## TECH
- Backend: Python
- Frontend: React
- Deployment: not planning to deploy and will be running locally
- AI Models: use models via azure ai foundry
- DB: local sqlite