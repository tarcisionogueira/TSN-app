-- 12/12: áudio sem fala passa a ter marcador próprio ([áudio sem fala]); a IA diz que veio sem som e segue a conversa.
update public.wa_mensagens set texto = '[áudio sem fala]' where tipo in ('audio','audioMessage') and texto = '[áudio]' and midia_destino like 'áudio%sem fala%';
