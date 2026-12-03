import React, {useState} from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';

const photo=require('./assets/pantry.png');
const columns:Record<string,number>={'RICE-1':0,'DAL-500':1,'OIL-1':2,'TEA-250':3,'RICE-BROWN-1':4};
const glyphs:Record<string,string>={Grains:'🍚',Pulses:'🥣',Cooking:'🌻',Beverages:'🍵'};
const sheet={width:2172,height:724,columns:5,top:108,cropHeight:558};
const cellWidth=sheet.width/sheet.columns;

export function ProductArt({product,api,hero=false}:{product:{sku:string;category:string;photo?:string};api:string;hero?:boolean}){
  const [size,setSize]=useState({width:0,height:0});
  const column=columns[product.sku];
  const scale=Math.min(size.width/cellWidth,size.height/sheet.cropHeight,hero ? 0.28 : 0.40);
  return <View style={styles.frame} accessible={false} onLayout={({nativeEvent:{layout}})=>{
    setSize(current=>current.width===layout.width&&current.height===layout.height?current:{width:layout.width,height:layout.height});
  }}>
    {product.photo?<Image accessible={false} source={{uri:api+product.photo}} resizeMode="contain" style={styles.uploaded}/>:
    column===undefined?<Text style={styles.placeholder}>{glyphs[product.category] || '🛍️'}</Text>:scale>0&&
      <View style={[styles.crop,hero&&styles.hero,{width:cellWidth*scale,height:sheet.cropHeight*scale}]}>
        <Image accessible={false} source={photo} resizeMode="stretch" style={{
          position:'absolute',width:sheet.width*scale,height:sheet.height*scale,left:-column*cellWidth*scale,top:-sheet.top*scale,
        }}/>
      </View>}
  </View>;
}
const styles=StyleSheet.create({
  frame:{width:'100%',height:'100%',alignItems:'center',justifyContent:'center'},
  crop:{overflow:'hidden'},
  placeholder:{fontSize:36},
  uploaded:{width:'100%',height:'100%'},
  hero:{borderRadius:19,transform:[{rotate:'7deg'}]},
});
