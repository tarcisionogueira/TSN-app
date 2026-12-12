-- 12/12: retranscrição do áudio 102 (2 KB, < 1 s) devolveu 'BidPro Brasil' — alucinação puxada pelo vocabulário do prompt. Desfeito.
update public.wa_mensagens set texto = '[áudio]', midia_destino = 'áudio curto demais (2 KB, menos de 1 s): sem fala' where id = 102 and texto = '[áudio] BidPro Brasil';
