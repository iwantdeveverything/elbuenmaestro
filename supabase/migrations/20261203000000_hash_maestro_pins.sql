-- Harden maestros.pin column to enforce salted scrypt KDF hashes instead of plaintext PINs

update public.maestros
set pin = 'scrypt$131072$8$1$3430b82078697f0b2c9f6cdda720e9f5$2c4692763ff4d1edf5af3acc9b4d56cbf45f693067a698354c7060dad618c703'
where pin = '1024';

update public.maestros
set pin = 'scrypt$131072$8$1$45e710082ed7603c45bacc7ccbde75c0$3db5c151edf6a19438bd0b76bb01320b17ef277a4640713885996a070489cddb'
where pin = '2048';

alter table public.maestros
  drop constraint if exists maestros_pin_check;

alter table public.maestros
  add constraint maestros_pin_scrypt_check
  check (pin like 'scrypt$%' and char_length(pin) >= 80);
