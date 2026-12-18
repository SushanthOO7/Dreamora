# Reproduce the checked-in fixture with model2vec==0.10.0. No app dependency.
import json, importlib.metadata
from model2vec import StaticModel
from huggingface_hub import snapshot_download
name='minishlab/potion-base-2M'
revision='389b9f64be5aa4ae7a6bc6fe95ef20ce485ae5da'
location=snapshot_download(name,revision=revision,allow_patterns=['config.json','model.safetensors','tokenizer.json','modules.json','*.txt'])
m=StaticModel.from_pretrained(location)
texts=['a sleeping cat in soft studio lighting','a drowsy feline resting beneath gentle photographic illumination','a sports car racing down the highway','ControlNet depth guided landscape']
print(json.dumps({'model':name,'revision':revision,'model2vecVersion':importlib.metadata.version('model2vec'),'texts':texts,'vectors':m.encode(texts).tolist()}))
