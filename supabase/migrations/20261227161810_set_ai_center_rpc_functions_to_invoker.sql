alter function public.allow_ai_center_request(text, text) security invoker;
alter function public.create_ai_center_request(text, text, text, text, text) security invoker;
alter function public.append_ai_center_message(text, uuid, text) security invoker;
