import {redirect} from "next/navigation";

export default async function Page({searchParams}:{searchParams:Promise<{senfx_strategy?:string}>|{senfx_strategy?:string}}){
 const params=await searchParams;
 const strategy=params?.senfx_strategy;
 redirect(strategy?'/dashboard?senfx_strategy='+encodeURIComponent(strategy):'/dashboard?tool=builder');
}
