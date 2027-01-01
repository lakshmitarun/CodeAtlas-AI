import 'server-only';
import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import {checkAbuseLimit,type AbuseScope} from './abuse-protection';

const destinations={signin:'/login',signup:'/signup',recovery:'/forgot-password',password:'/reset-password',signout:'/login'} as const;
export async function enforceAuthAbuse(scope:keyof typeof destinations){
  // The scope is selected by the actual action, never by the URL or a form field.
  // This still applies if a Server Action is invoked through a different page.
  const result=await checkAbuseLimit([scope satisfies AbuseScope],await headers());
  if(!result.allowed)redirect(`${destinations[scope]}?message=${result.status===429?'rate-limit':'unavailable'}`);
}
